import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { TicketCi } from "./store.ts";
import { newerWeightedOf } from "./total.ts";
import { totalsOf } from "./weigh.ts";

/** The weighted CI minutes a ticket may run before the board warns its worker when the host file names no budget (`tickets.ciBudgetMinutes`). */
export const DEFAULT_CI_BUDGET_MINUTES = 300;

/** What the board does about a ticket's CI at `weighted` minutes: nothing, the one warning, or a hold at `multiple` times the budget (2 for the first hold). */
export type BudgetStep = Readonly<{ kind: "none" }> | Readonly<{ kind: "warn" }> | Readonly<{ kind: "hold"; multiple: number }>;

/** How a card shows a ticket's CI against its budget: under it, over it, or at twice it and held. */
export type BudgetState = "ok" | "over" | "held";

/** The least time between two holds of one ticket, whatever multiple of its budget it has reached. */
export const HOLD_GAP_MS = 30 * 60_000;

/** What the board holds of a ticket's warning, holds and first full read, which decide whether a step is due. */
export type BudgetRecord = Pick<TicketCi, "warned" | "held" | "heldBudget" | "heldAt" | "historyReadAt" | "total">;

/**
 * The step due for a ticket that has run `weighted` weighted minutes against `budget`, given what it was already warned and held at (its `record`). At twice the budget, and again at each further whole budget, it is a hold, which also stands for the
 * warning if none was sent. Otherwise, past the budget (strictly) and not yet warned it is the warning. A budget of 0 is none, and so is a total the ticket was already warned or held for. {@link holdDue} says whether a hold may be taken. PURE.
 * A run that goes on pushing is held again at each further whole budget, because a hold that fired once would let a loop run on unchecked.
 * @param weighted the weighted CI minutes the ticket has run
 * @param budget the ticket's budget, in weighted minutes
 * @param record the board's record of the ticket's warnings and holds, undefined for none
 */
export function budgetStep(weighted: number, budget: number, record: BudgetRecord | undefined): BudgetStep {
  if (budget <= 0) return { kind: "none" };
  const multiple = Math.floor(weighted / budget);
  if (multiple >= 2 && multiple > timesHeld(record, budget)) return { kind: "hold", multiple };
  return weighted > budget && record?.warned === undefined ? { kind: "warn" } : { kind: "none" };
}

/**
 * The multiple of `budget` that the ticket's `record` says it has been held for, 1 for one never held. A multiple recorded against another budget (the host file's is read live) is counted in the minutes it stood for, so that a raised budget
 * does not put the next hold further off than twice the new one.
 * @param record the board's record of the ticket's holds, undefined for none
 * @param budget the budget the multiple is counted against
 */
function timesHeld(record: BudgetRecord | undefined, budget: number): number {
  if (record?.held === undefined) return 1;
  if (record.heldBudget === undefined) return record.held;
  return Math.max(1, Math.floor((record.held * record.heldBudget) / budget));
}

/**
 * Whether a hold that {@link budgetStep} names may be taken at `now`, on what the ticket's `record` holds: `due`, or why not. `unread`: its history has not been read in full. `backfill`: the jobs of `runs` that started since that read and the last
 * hold did not take the total past a further whole `budget` (above 0), which the older jobs had already reached without them. `gap`: the last hold was under {@link HOLD_GAP_MS} ago. PURE.
 * A backfill never holds, however late it is read, since a re-run's jobs start anew and so count as new.
 * @param record the board's record of the ticket's warnings, holds and first full read
 * @param runs the ticket's CI runs
 * @param given the budget and the time now
 * @param given.budget the ticket's budget, in weighted minutes
 * @param given.now the time now, in milliseconds
 */
export function holdDue(record: BudgetRecord | undefined, runs: readonly BranchCiRun[], { budget, now }: Readonly<{ budget: number; now: number }>): "due" | "unread" | "backfill" | "gap" {
  if (record?.historyReadAt === undefined) return "unread";
  const weighted = totalsOf(runs).weighted + (record.total?.ticket.weighted ?? 0);
  if (Math.floor(weighted / budget) <= Math.floor((weighted - newerWeightedOf(record, runs)) / budget)) return "backfill";
  return record.heldAt === undefined || now - record.heldAt >= HOLD_GAP_MS ? "due" : "gap";
}

/**
 * How the card shows `weighted` minutes against `budget`. PURE.
 * @param weighted the weighted CI minutes the ticket has run
 * @param budget the ticket's budget, in weighted minutes
 */
export function budgetState(weighted: number, budget: number): BudgetState {
  if (budget <= 0 || weighted <= budget) return "ok";
  return weighted >= 2 * budget ? "held" : "over";
}

/**
 * The line a worker is told in its pane when its ticket has run `weighted` minutes, past its `budget`: one line, as the board's other prompts are. An `advisory` ticket is never held, so its line names no hold; the others name the next total that holds. PURE.
 * An advisory ticket, on public repositories whose minutes are not billed, is warned and never held.
 * @param weighted the weighted CI minutes the ticket has run
 * @param budget the ticket's budget, in weighted minutes
 * @param given the advisory flag, false by default
 * @param given.advisory whether the ticket is advisory
 */
export function warnPrompt(weighted: number, budget: number, { advisory = false }: Readonly<{ advisory?: boolean }> = {}): string {
  const holdsAt = advisory ? "" : `; at ${Math.max(2, Math.floor(weighted / budget) + 1) * budget} the board holds this run`;
  return `CI budget: this ticket has run ~${weighted} weighted CI minutes of its ${budget}. Run the tests locally and batch your fixes into one push${holdsAt}.`;
}

const timesWords = (multiple: number): string => (multiple === 2 ? "twice" : `${multiple} times`);

/**
 * Why a run is held, as the card and the next round's brief give it. PURE.
 * @param weighted the weighted CI minutes the ticket has run
 * @param budget the ticket's budget, in weighted minutes
 * @param multiple the multiple of the budget the hold is for
 */
export const holdReason = (weighted: number, budget: number, multiple: number): string =>
  `Held: CI ~${weighted} min, over ${timesWords(multiple)} this ticket's budget of ${budget}`;
