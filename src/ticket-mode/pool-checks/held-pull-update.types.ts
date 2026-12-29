// @ts-check

import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { UpdateBranchResult } from "../../plugins/contracts/code-host/pull-writes.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ForeignRedsRead } from "./pool-foreign-checks.types.ts";

/**
 * What {@link updateOnFix} did: the answer for the pull request; or, for the hold made next, the record with the merged fixes it found the pull request already has (`held`), or why the board cannot update it (`why`), which its card says.
 */
export type FixUpdate = Readonly<{ held?: CheckHead; why?: string }> | { lines: string[]; answer: CheckHead };

/** A held head that waits on the checks of the main branch. */
export type WaitingOnMain = { waitingOnMain: readonly string[] };

/** The fixes of the board, by ticket. */
export type FixesRecord = { fixes: Readonly<Record<string, string>> };

/** A pull request and the fixes that may be applied to it. */
export type UpdateOnFixInput = { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; known: CheckHead | undefined; reds: ForeignRedsRead; };

/** A pull request with the fixes merged to main that it may take. */
export type MergedFixesInput = { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; head: string; known: CheckHead; merged: [string, string][]; mainBranch: string; };

/** A fix update's pull request and what it was asked with. */
export type FixUpdateAnswerInput = { entry: Entry; url: string; head: string; read: PullFeedback; known: CheckHead; merged: [string, string][]; tickets: string[]; applied: string[]; result: UpdateBranchResult; };

/** The fixes merged to main a pull request may take, and the tickets that name them. */
export type FixAnswerInput = { entry: Entry; url: string; head: string; merged: [string, string][]; tickets: string[]; applied: string[]; };

/** A held pull request, with the run and reds it is read with. */
export type UpdateHeldInput = { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; known: CheckHead | undefined; reds: ForeignRedsRead; };

/** What a held pull request's update answers: the lines it says, and the answer, or none. */
export type HeldAnswer = { lines: string[]; answer: CheckHead | null };

/** A held pull request whose checks wait on main, with the reds it is read with. */
export type HeldMainInput = { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; head: string; known: CheckHead & { waitingOnMain: readonly string[] }; checks: readonly FailingCheck[]; reds: ForeignRedsRead; };

/** A pull request whose update comes from main, with the checks it waits on. */
export type UpdateFromMainInput = { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; head: string; known: CheckHead & { waitingOnMain: readonly string[] }; checks: readonly FailingCheck[]; };

/** What an update from main answers: the lines it says, and the answer. */
export type MainUpdateAnswer = { lines: string[]; answer: CheckHead };

/** A pull request whose update from main is answered, with the result of the update. */
export type MainUpdateInput = { entry: Entry; url: string; head: string; read: PullFeedback; known: CheckHead & { waitingOnMain: readonly string[] }; checks: readonly FailingCheck[]; result: UpdateBranchResult; };

/** A pull request whose update from main was refused, with the reason. */
export type RefusedMainInput = { entry: Entry; known: CheckHead; checks: readonly FailingCheck[]; reason: string; };
