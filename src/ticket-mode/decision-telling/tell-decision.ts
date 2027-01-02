// @ts-check
/**
 * module: a live run's session is told of a Decision its agent was not given (HEY-629). A worker reads its ticket's Decisions once, before its plan, so one recorded during its round would otherwise wait for the next.
 *
 * NO RECORD OF ITS OWN IS KEPT. A run is owed a Decision when the text its agent was last given lacks one the board's copy of the ticket holds. Telling moves that text on, so the same Decision is not told twice, over a
 * restart of the board too, and the tracker refresh, which compares with the same text, says nothing more of it.
 */

import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";
import { boardRecordsOf, changeApartFromRecords } from "../decisions/board-records.ts";
import { isAskingForWork } from "../decisions/decisions-change.ts";
import { tellFromBoardAsSent } from "../pane-screen/pool-pane-input.ts";
import { PaneInputRefusalError } from "../pane-screen/pool-pane-input/refusal.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isSameRun, log, messageOf, runMembers, runPlace, update } from "../pool/pool-state.ts";
import { isResultWritten } from "../pool-settle/pool-outcome.ts";
import { holdSessionDecisionsOf } from "../pool-ticket-text/pool-decisions-change.ts";
import { changeFile } from "../pool-ticket-text/pool-ticket-change-text.ts";
import { isPromptBehindWorking } from "../pool-watch/run-stops/working-screens.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { isPlannersRound, planReadOf } from "../queue/rounds/queue-decisions.ts";
import { movePlannerRead } from "../queue/ticket-reads/queue-answer.ts";
import { recordChangeGiven } from "../queue/ticket-reads/queue-ticket-text.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { DecisionSession, GivenRun, LineTelling, PassRun, TypedRead } from "./tell-decision.types.ts";

/** The reason last logged for each ticket of a pool that could not be told, so a refusal met at every pass is said once. */
const saidRefusals = new WeakMap<PoolContext, Map<string, string>>();

/**
 * Tell each ticket of the run `entry` that is owed a Decision, and answer whether a line was typed: a pass's look for a run that was starting, or whose pane could not be typed into. A run resumed this pass is left, as the
 * status read before its resume prompt is not its answer to it.
 * @param context the pool
 * @param entry the run, through its first ticket
 * @param run the run's herdr name, and the names resumed this pass
 */
export async function tellOwedDecisions(context: PoolContext, entry: Entry, run: PassRun): Promise<boolean> {
  if (run.resumed.has(run.name)) return false;
  let wasTold = false;
  for (const member of runMembers(context, entry)) wasTold = await wasToldIfOwed(context, member) || wasTold;
  return wasTold;
}

/** Whether a line was typed for the ticket of `member`, which the pool `context` tells only when it is owed one. */
async function wasToldIfOwed(context: PoolContext, member: Entry): Promise<boolean> {
  if (!isOwedDecision(context, member)) return false;
  const session = await tellDecision(context, member.ticket.key);
  return session.kind === "told";
}

/**
 * Tell the session of ticket `key`'s run, in one line, that a new Decision stands on the ticket, when its agent was not given it, and answer what happened. It never throws for a run that cannot be told.
 * @param context the pool
 * @param key the ticket's key
 */
export async function tellDecision(context: PoolContext, key: string): Promise<DecisionSession> {
  const entry = context.store.get().entries.find((each) => each.ticket.key === key);
  if (entry === undefined) return { kind: "no-live-run", why: "no run of it is on the board" };
  const unreached = unreachedRun(context, entry);
  if (unreached !== null) return unreached;
  const before = planReadOf(entry);
  if (before === undefined) return notTold("the board does not know which text its run was given");
  if (!isOwedDecision(context, entry)) return notTold("its session was given this Decision already");
  if (context.telling.has(key)) return notTold("the board is sending its run a change of the ticket now, and tries again");
  return tellGivenRun(context, { entry, before });
}

/**
 * Whether the board's copy of the ticket of `entry` holds a Decision that the text its agent was last given lacks. The texts are compared whole first, so a quiet pass costs nothing.
 * @param context the pool
 * @param entry the run
 */
function isOwedDecision(context: PoolContext, entry: Entry): boolean {
  const before = planReadOf(entry);
  const { key, description } = entry.ticket;
  if (before === undefined || before.description === description) return false;
  const records = boardRecordsOf(context.store.get(), key);
  return isAskingForWork(changeApartFromRecords(before.description, description, records));
}

/**
 * Why no line can be typed to the run `entry` as it is now, or null when its agent is at work or waits on its own.
 * @param context the pool
 * @param entry the run
 */
function unreachedRun(context: PoolContext, entry: Entry): DecisionSession | null {
  if (entry.talk === true) return notTold("a talk session is open on its run, and a person is talking to it");
  if (isParked(entry)) return notTold("its run waits on a person: answer it, or use respond or retry");
  if (entry.phase === "queued") return { kind: "no-live-run", why: "its run is queued, and reads the Decisions when it starts" };
  if (entry.phase === "finished") return { kind: "no-live-run", why: "its run has finished" };
  const { name } = runPlace(context, entry);
  if (entry.phase === "starting" || context.startedHere.has(name)) return notTold("its run is starting, and is told once it can take words unless its brief already holds the Decision");
  if (entry.waiting === true || isPromptBehindWorking(context, name)) return notTold("its pane shows a prompt, and the board tries again");
  if (context.attachRetries.has(name) || context.writeRetries.has(name) || isResultWritten(runPlace(context, entry).dir)) return notTold("its run has written its result, which the board is still recording");
  return null;
}

/**
 * Type the line to a run that is owed it, and record that its agent was given the ticket's text. No other telling of the ticket, the tracker refresh's included, starts meanwhile.
 * @param context the pool
 * @param run the run, and the text its agent was last given
 */
async function tellGivenRun(context: PoolContext, run: GivenRun): Promise<DecisionSession> {
  const { key, description, updatedAt } = run.entry.ticket;
  const read = ticketReadOf({ description, updatedAt }, context.now());
  try {
    context.telling.add(key);
    return await typeAndRecord(context, run, read);
  } finally {
    context.telling.delete(key);
  }
}

/**
 * Hold the Decision for a merge (HEY-348), type the line, and move the text the agent was given on as the line is sent, so a board stopped during the wait that follows does not type it again. A run that ended during
 * that wait has the move withdrawn. A run whose result was written before the line went keeps its old text, so that result is still read as written without the Decision (HEY-666).
 * @param context the pool
 * @param run the run, and the text its agent was last given
 * @param read the ticket's text the agent is told of
 */
async function typeAndRecord(context: PoolContext, run: GivenRun, read: TicketRead): Promise<DecisionSession> {
  const { entry } = run;
  const { key } = entry.ticket;
  holdSessionDecisionsOf(context, entry, read);
  const onSent = (): void => { if (isSameRun(context, entry) && !isResultWritten(runPlace(context, entry).dir)) update(context, (queue) => givenText(queue, { ...run, read })); };
  const typed = await attemptAsync(() => typeLine(context, run, { read, onSent }));
  if (!typed.ok) return refusedTelling(context, key, messageOf(typed.error));
  saidRefusals.get(context)?.delete(key);
  if (!isSameRun(context, entry)) update(context, (queue) => withdrawn(queue, { ...run, read }));
  return { kind: "told" };
}

/**
 * Write what changed beside the run's brief, and type the line that names it, by the delivery `pane_input` has, with its guards.
 * @param context the pool
 * @param run the run, and the text its agent was last given
 * @param telling the ticket's text the agent is told of, and what records that the line was sent
 * @param telling.read the ticket's text the agent is told of
 * @param telling.onSent what records that the line was sent
 */
async function typeLine(context: PoolContext, run: GivenRun, { read, onSent }: LineTelling): Promise<void> {
  const { entry, before } = run;
  const { key } = entry.ticket;
  const path = join(runPlace(context, entry).dir, `decision-added-${context.now()}.md`);
  const records = boardRecordsOf(context.store.get(), key);
  await writeFile(path, changeFile(before, read, records));
  const text = `From the board: a new Decision stands on ${key}. Read ${path} before your next step: it holds the ticket as it reads now, and a Decision there overrides the plan.`;
  const typed = await attemptAsync(() => tellFromBoardAsSent(context, key, { text, onSent }));
  if (typed.ok) return;
  if (typed.error instanceof PaneInputRefusalError) await rm(path, { force: true });
  throw typed.error;
}

/**
 * The queue once the agent of the run was given the text: a planner's round moves only what its planner read, so the worker round after it still opens with the change (HEY-195).
 * @param queue the board's queue
 * @param told the run, the text its agent had, and the text it was told of
 */
function givenText(queue: Queue, told: TypedRead): Queue {
  const { entry, before, read } = told;
  const { key } = entry.ticket;
  if (isPlannersRound(entry)) return movePlannerRead(queue, key, read);
  return recordChangeGiven(queue, key, { change: { at: read.readAt, from: before.description, to: read.description }, read });
}

/**
 * The queue with the telling of a run that has since ended or been started again taken back, so the ticket still counts the Decision as not given. Nothing changes where the text was moved on again since.
 * @param queue the board's queue
 * @param told the run as it was typed into, and the text it was told of
 * @param told.entry the run as it was typed into
 * @param told.read the text it was told of
 */
function withdrawn(queue: Queue, { entry, read }: TypedRead): Queue {
  const { briefedAgainst, plannerRead, ticketChanges } = entry;
  const isTold = (each: Entry): boolean => each.briefedAgainst === read || each.plannerRead === read;
  return { ...queue, entries: queue.entries.map((each) => (isTold(each) ? { ...each, briefedAgainst, plannerRead, ticketChanges } : each)) };
}

function refusedTelling(context: PoolContext, key: string, message: string): DecisionSession {
  const why = message.split("\n", 1)[0] ?? "";
  const said = saidRefusals.get(context) ?? new Map<string, string>();
  saidRefusals.set(context, said);
  if (said.get(key) !== why) log(`${key} could not be told of its new Decision: ${why}`);
  said.set(key, why);
  return notTold(`${why}; the board tries again`);
}

const notTold = (why: string): DecisionSession => ({ kind: "not-told", why });
