// @ts-check

/** Whether a held plan stands, now that the ticket has new Decisions (HEY-589). The first finding that applies decides, and only a plan that passes every one is put to the model. */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { boardRecordsOf, changeApartFromRecords, withoutBoardRecords } from "../decisions/board-records.ts";
import { isAskingForReplan, isAskingForWork, linesToQuote } from "../decisions/decisions-change.ts";
import { withoutDecisions } from "../decisions/ticket-decisions.ts";
import { JUDGE_BOUNDS } from "../narrowed-lines/narrowing-judge.ts";
import { dateOf } from "../pool/pool-answer.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { messageOf, runPlace } from "../pool/pool-state.ts";
import type { MovedFiles } from "../pool-settle/plan-attach.types.ts";
import { checksFor, planFiles } from "../pool-settle/plan-file-checks.ts";
import { plannedMoves } from "../pool-ticket-text/after-merge-move.ts";
import { withMoves } from "../pool-ticket-text/after-merge-move/ticket-rewrite.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { planReadOf } from "../queue/rounds/queue-decisions.ts";
import { askHeadless } from "../readiness/headless-claude.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import { judgeHeldPlan } from "./held-plan-question.ts";
import type { CheckedHeldPlan, HeldPlan, HeldVerdict } from "./held-plans.types.ts";

/**
 * The verdict on the held plan of the run `entry`, with the ticket read fresh. THROWS, naming the run that was not retried, when the tracker cannot give the ticket.
 * @param context the pool the run is on
 * @param entry the finished planning run
 * @param held its plan on disk
 */
export async function checkHeldPlan(context: PoolContext, entry: Entry, held: HeldPlan): Promise<HeldVerdict> {
  const { key } = entry.ticket;
  const fresh = await readFresh(context, key);
  const briefed = planReadOf(entry);
  if (briefed === undefined) return amended("the run recorded no text of the ticket to tell a new Decision by");
  const records = boardRecordsOf(context.store.get(), key);
  const change = changeApartFromRecords(briefed.description, fresh.description, records);
  if (!isAskingForWork(change)) return amended("the ticket has no new Decision since its planner read it");
  const added = linesToQuote(change.added);
  if (isChangedElsewhere(await asPlanned(held, briefed), fresh, records)) return amended("the ticket's description changed outside its Decisions", added);
  return isAskingForReplan(change.added) ? amended("a new Decision asks for a re-plan", added) : checkedPlan(context, entry, { held, briefed, fresh, added });
}

/**
 * The descriptions the ticket has when nobody has edited it since the planner read it (`briefed`): that text, and, for a `held` plan that moves Before-merge lines, that text with its moves made, which an attach that
 * failed after writing them left on the ticket.
 * @param held the plan on disk
 * @param briefed the ticket as the planner read it
 */
async function asPlanned(held: HeldPlan, briefed: TicketRead): Promise<readonly string[]> {
  const planned = plannedMoves(await planTexts(held.directory), briefed.description);
  return "refusal" in planned ? [briefed.description] : [briefed.description, withMoves(briefed.description, planned.moves, dateOf(briefed.readAt))];
}

/** The texts of the markdown files in `directory`. */
async function planTexts(directory: string): Promise<string[]> {
  const names = await readdir(directory);
  return Promise.all(names.filter((name) => name.endsWith(".md")).map((name) => readFile(join(directory, name), "utf8")));
}

/** Whether the `fresh` ticket's description differs outside its Decisions from each of `planned`, the board's own entries (`records`) aside. PURE. */
const isChangedElsewhere = (planned: readonly string[], fresh: Ticket, records: readonly string[]): boolean => {
  const outside = (description: string): string => withoutDecisions(withoutBoardRecords(description, records));
  return planned.every((description) => outside(description) !== outside(fresh.description));
};

const amended = (why: string, added: readonly string[] = []): HeldVerdict => ({ path: "amended", why, added });

async function readFresh(context: PoolContext, key: string): Promise<Ticket> {
  const read = await attemptAsync(() => context.source.read(key));
  if (!read.ok) throw new Error(`the tracker could not be read (${messageOf(read.error)}), so ${key} was not retried`, { cause: read.error });
  if (read.value === null) throw new Error(`the tracker has no ticket ${key}, so it was not retried`);
  return read.value;
}

/** The verdict of the board's own plan checks on the plan `checked` of the run `entry` of the pool `context`, the stated conflict aside, and then of the model. */
async function checkedPlan(context: PoolContext, entry: Entry, checked: CheckedHeldPlan): Promise<HeldVerdict> {
  const { key } = entry.ticket;
  const { held, briefed, added } = checked;
  const closed = closedWorkOf(ticketDirectory(context.settings, key));
  const checks = checksFor(runPlace(context, entry).dir, key, { given: entry.findingsGiven, read: briefed, ticket: entry.ticket, closed });
  const found = planFiles(held.directory, { ...checks, allowsStatedConflict: true });
  return "refusal" in found ? amended(`the board refuses the plan: ${found.refusal}`, added) : judged(context, checked, found);
}

/** The model's verdict, asked by the pool `context`, on the plan `held` against the ticket read `fresh` with its `added` Decision lines; `found` holds its files. */
async function judged(context: PoolContext, { held, fresh, added }: CheckedHeldPlan, found: MovedFiles): Promise<HeldVerdict> {
  const ask = context.deps.narrowingJudge ?? askHeadless(realExecAsync, context.settings.stateDir, JUDGE_BOUNDS);
  const plan = await Promise.all(found.files.map((file) => readFile(file, "utf8")));
  const answer = await judgeHeldPlan(ask, { title: fresh.title, description: fresh.description, heldOn: held.heldOn, added, plan });
  if (typeof answer === "string") return amended(`the check of the held plan could not run: ${answer}`, added);
  if (answer.verdict === "amend") return amended(answer.why === "" ? "the check found that the plan needs a change" : answer.why, added);
  return { path: "attached", why: answer.why, found, read: ticketReadOf(fresh, context.now()) };
}
