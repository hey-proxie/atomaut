import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { CiTotal } from "./total.types.ts";

/**
 * What the board holds of one ticket's CI: the workflow runs of its branch by run id (every repository the ticket is worked in; a run id is unique across them), when it was last read, the total weighted minutes it was warned at (`warned`), and the
 * multiple of its budget it was last held at (`held`, 2 for the first hold at twice the budget) with the budget it was a multiple of (`heldBudget`). `heldAt` is when the board last held the run, and is unset for a multiple recorded without a
 * hold. `historyReadAt` is when the first read every repository answered began. `closedReadAt` is when the first read in full began that was made after every pull request of the run had merged or closed (HEY-201): the closing read.
 * `advisory` is set while the run works only in public repositories, whose ticket is warned and never held. `total` stands for the runs whose jobs nothing reads any more, which are then no longer in `runs` (HEY-274, `total.ts`).
 * The record is kept by ticket, beside the run log, because a ticket's pushes outlive any one run of it: a run that is dropped or retried keeps its ticket's total. Its history and last hold stay on the queue too, so a restart forgets neither.
 */
export type TicketCi = Readonly<{ runs: Readonly<Record<string, BranchCiRun>>; readAt: number; warned?: number; held?: number; heldBudget?: number; heldAt?: number; historyReadAt?: number; closedReadAt?: number; advisory?: true; total?: CiTotal }>;

/**
 * Why a queued run is held back, and for how long: the reason the card and the next round's brief give (`reason`), when it was held (`at`), and how many passes of the board have gone by (`passes`). Once {@link HOLD_PASSES} have, the hold
 * is `released` and the run may start; the reason stays for its brief. A fresh hold has had none.
 */
export type CiHold = Readonly<{ reason: string; at: number; passes: number; released?: true }>;

/** What a step of the budget records: the total the worker was warned at, the multiple the ticket is held for and the budget it is of, and when the run was held. */
export type BudgetStepRecord = Pick<TicketCi, "warned" | "held" | "heldBudget" | "heldAt">;

/** What a read of a ticket's runs records: the runs read, the time, and when the read began if every repository answered. */
export type RecordedRead = { read: readonly BranchCiRun[]; now: number; fullSince?: number };

/** Whether a ticket is advisory: set when its runs work only in public repositories. */
export type AdvisoryFlag = Readonly<{ advisory: boolean }>;
