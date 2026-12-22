// module: a ticket's CI budget (A11-261) -- when the board warns the worker, when it holds the run, and the words it says both in -- PURE
//
// THE BUDGET IS A NUMBER OF WEIGHTED MINUTES PER TICKET (`tickets.ciBudgetMinutes`; 0 is none). Passing it warns the worker once. Reaching twice the budget holds the run until the board's next round, and a run that goes on pushing is held
// again at each further whole budget (three times, four times), because a hold that fired once and never again would let a loop run on unchecked. The hold is the board's own act and no person's: it stops a live run and queues it again. A HOLD IS FOR NEW CI ONLY (`holdDue`, HEY-122): a BACKFILL, the minutes of jobs that started before the ticket's first full read or last hold, however late they are read, never holds (a re-run's jobs start anew, so they count); an ADVISORY ticket (only public repositories, whose minutes are not billed) is warned and never held.
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { TicketCi } from "./store.ts";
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
 */
function timesHeld(record: BudgetRecord | undefined, budget: number): number {
  if (record?.held === undefined) return 1;
  if (record.heldBudget === undefined) return record.held;
  return Math.max(1, Math.floor((record.held * record.heldBudget) / budget));
}

/**
 * Whether a hold that {@link budgetStep} names may be taken at `now`, on what the ticket's `record` holds: `due`, or why not. `unread`: its history has not been read in full. `backfill`: the jobs of `runs` that started since that read and the last
 * hold did not take the total past a further whole `budget` (above 0), which the older jobs, those of the kept total among them, had already reached without them. `gap`: the last hold was under {@link HOLD_GAP_MS} ago. PURE.
 */
export function holdDue(record: BudgetRecord | undefined, runs: readonly BranchCiRun[], { budget, now }: Readonly<{ budget: number; now: number }>): "due" | "unread" | "backfill" | "gap" {
  if (record?.historyReadAt === undefined) return "unread";
  const since = Math.max(record.historyReadAt, record.heldAt ?? 0);
  const past = record.total?.ticket.weighted ?? 0;
  const multipleOf = (some: readonly BranchCiRun[]): number => Math.floor((past + totalsOf(some).weighted) / budget);
  if (multipleOf(runs) <= multipleOf(startedBy(runs, since))) return "backfill";
  return record.heldAt === undefined || now - record.heldAt >= HOLD_GAP_MS ? "due" : "gap";
}

/** `runs` with only the jobs that had not started after `since`: the CI that is not new to a hold. A job's own start decides, since a re-run keeps its run's creation time. PURE. */
function startedBy(runs: readonly BranchCiRun[], since: number): BranchCiRun[] {
  return runs.map((run) => ({ ...run, jobs: run.jobs.filter((job) => !(Date.parse(job.startedAt ?? "") > since)) }));
}

/** How the card shows `weighted` minutes against `budget`. PURE. */
export function budgetState(weighted: number, budget: number): BudgetState {
  if (budget <= 0 || weighted <= budget) return "ok";
  return weighted >= 2 * budget ? "held" : "over";
}

/** The line a worker is told in its pane when its ticket has run `weighted` minutes, past its `budget`: one line, as the board's other prompts are. An `advisory` ticket is never held, so its line names no hold; the others name the next total that holds. PURE. */
export function warnPrompt(weighted: number, budget: number, { advisory = false }: Readonly<{ advisory?: boolean }> = {}): string {
  const holdsAt = advisory ? "" : `; at ${Math.max(2, Math.floor(weighted / budget) + 1) * budget} the board holds this run`;
  return `CI budget: this ticket has run ~${weighted} weighted CI minutes of its ${budget}. Run the tests locally and batch your fixes into one push${holdsAt}.`;
}

const timesWords = (multiple: number): string => (multiple === 2 ? "twice" : `${multiple} times`);

/** Why a run is held, as the card and the next round's brief give it. PURE. */
export const holdReason = (weighted: number, budget: number, multiple: number): string =>
  `Held: CI ~${weighted} min, over ${timesWords(multiple)} this ticket's budget of ${budget}`;
