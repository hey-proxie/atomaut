// @ts-check
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { capDecided, MAX_CAP_PLANS, ticketWaitEnded, ticketWaits } from "../../queue/rounds/queue-cap.ts";
import type { CapDecision } from "../../queue/rounds/queue-cap.types.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { parseCapDecision } from "../../round-limits/cap-decision.ts";
import { CAP_DECISION_FILE } from "../../round-limits/cap-files.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { PLAN_DIR } from "../../worker-files/worker-files.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, messageOf, runPlace, update } from "../pool-state.ts";
import type { AttachAmended, CapSettled, EndedRead, TicketWaitRead } from "./pool-cap.types.ts";


/**
 * Whether the planner's plan folder holds an amended plan file: a `round` Decision may be recorded in the plan too, and the board attaches it when it is there.
 * @param directory the ticket's folder, which holds the plan folder
 */
const didWritePlan = (directory: string): boolean => existsSync(join(directory, PLAN_DIR)) && readdirSync(join(directory, PLAN_DIR)).length > 0;

/** Whether this machine attaches a plan to a ticket (A11-495): its `settings` name a plan pattern and its tracker (`source`) takes plan files. A deciding agent at the cap on a machine that does not writes its decision alone. */
export const doesAttachPlans = ({ settings, source }: Pick<PoolContext, "settings" | "source">): boolean => settings.plan !== null && source.attachPlan !== undefined;

/**
 * The planner's round at the cap ended `reviewed`: its decision is read from the run's folder. A `round` Decision that amended the plan has the plan attached first (`attachAmended` answers null once it is attached, else the words that refuse it). A `waiting`
 * decision that names the run's own ticket is no decision. On a machine that attaches no plans ({@link doesAttachPlans}) an amended plan is ignored with a log line, not refused, since a refusal would hand the run to a person (A11-495). Answers the
 * decision for the caller to end the run with and record, or the refusal.
 * A round cap is not on the escalation list, so the planner's round decides it: settleCapRound takes a recorded Decision or a wait on a named ticket, and a `needs-human` outcome naming an escalation item goes to a person.
 * @param context the pool's context
 * @param entry the run at the cap
 * @param attachAmended attaches the amended plan, answering null once it is attached, else the words that refuse it
 */
export async function settleCapRound(context: PoolContext, entry: Entry, attachAmended: AttachAmended): Promise<CapSettled> {
  const directory = runPlace(context, entry).dir;
  const path = join(directory, CAP_DECISION_FILE);
  if (!existsSync(path)) return { refused: `the planner's round wrote no ${CAP_DECISION_FILE}` };
  const read = parseCapDecision(readFileSync(path, "utf8"), path);
  if (typeof read === "string") return { refused: read };
  if (read.decision === "waiting" && read.ticket === entry.ticket.key) return { refused: `${path} says the run waits on its own ticket, ${entry.ticket.key}` };
  if (read.decision === "round" && (entry.capPlans ?? 0) > MAX_CAP_PLANS) return { refused: `the board has asked the planner about ${entry.ticket.key} ${entry.capPlans} times at its round cap, so another round is refused: mark the run as waiting on a ticket, or escalate` };
  const refused = read.decision === "round" ? await amendedPlanRefusal(context, entry, attachAmended) : null;
  return refused === null ? { decided: read } : { refused };
}

/**
 * The words that refuse the amended plan the deciding agent of `entry` wrote beside a `round` decision, or null when it wrote none or it is attached (`attachAmended`). On a machine that attaches no plans ({@link doesAttachPlans}) the plan is ignored with a log line
 * and the decision stands, since a refusal would hand the run to a person (A11-495). `context` is the pool's.
 */
async function amendedPlanRefusal(context: PoolContext, entry: Entry, attachAmended: AttachAmended): Promise<string | null> {
  if (!didWritePlan(ticketDirectory(context.settings, entry.ticket.key))) return null;
  if (doesAttachPlans(context)) return attachAmended();
  log(`${entry.ticket.key}: the deciding agent at the round cap wrote an amended plan, but this machine attaches no plans, so its decision alone is recorded`);
  return null;
}

/**
 * The planner's round ended with `decided`: record it on the run, which has finished by now, and say so.
 * @param context the pool's context
 * @param key the ticket's key
 * @param decided the planner's decision
 */
export function recordCapDecision(context: PoolContext, key: string, decided: CapDecision): void {
  update(context, (queue) => capDecided(queue, key, { decision: decided, now: context.now() }));
  log(decided.decision === "waiting" ? `${key}: the planner marked the run as waiting on ${decided.ticket}` : `${key}: the planner recorded a Decision and the board starts one more round with it`);
}

/**
 * Whether the tracker's pull requests of a ticket all ended in a merge: at least one merged, and none is open.
 * @param pulls the state of each of the ticket's pull requests, when the tracker says
 */
const arePullsMerged = (pulls: Readonly<Record<string, string>> = {}): boolean => {
  const states = Object.values(pulls);
  return states.includes("merged") && !states.includes("open");
};

/** The longest a run waits on a ticket before the planner is asked again (A11-343): a ticket that never merges must not hold a run for ever. */
export const WAIT_LIMIT_MS = 7 * 24 * 60 * 60_000;

/**
 * Start again every finished run waiting on a ticket (A11-343) whose wait has ended: that ticket's pull request merged, or the tracker completed, canceled or marked it a duplicate. The run goes back on the queue as a round of its worker (`ticketWaitEnded`). A read the tracker
 * refuses changes nothing, and the next sweep asks again. A tracker that can read neither the ticket's state nor its pull requests still has the wait end at `WAIT_LIMIT_MS`, so a run never waits for ever on what nothing can see.
 * @param context the pool's context
 */
export async function resumeTicketWaits(context: PoolContext): Promise<void> {
  const waits = ticketWaits(context.store.get());
  if (waits.length === 0) return;
  const keys = [...new Set(waits.map(({ on }) => on))];
  const swept = await attemptAsync(() => readAndEndWaits(context, waits, keys));
  if (swept.ok) return readAnswered(context, "ticket-waits");
  readMissed(context, { key: "ticket-waits", service: "linear", words: `the tickets ${keys.join(", ")} could not be read for the runs waiting on them (${messageOf(swept.error).split("\n", 1)[0]}); the next sweep asks again`, undone: "runs waiting on a ticket are not started again" });
}

/**
 * Reads the tracker's state of each ticket the waits are on, then ends each wait whose ticket has ended, in the order of `waits`.
 * @param context the pool's context
 * @param waits the runs waiting on a ticket
 * @param keys the tickets the runs wait on, each once
 */
async function readAndEndWaits(context: PoolContext, waits: ReturnType<typeof ticketWaits>, keys: string[]): Promise<void> {
  const { source } = context;
  const pulls = source.pullStates === undefined ? new Map() : await source.pullStates(keys);
  const states = source.stateTypes === undefined ? new Map() : await source.stateTypes(keys);
  const isKnown = source.stateTypes !== undefined;
  for (const wait of waits) endWaitIfEnded(context, wait, { pulls, states, known: isKnown });
}

/**
 * Ends the run's wait on its ticket when the tracker says that ticket has ended, and queues a round of its worker.
 * @param context the pool's context
 * @param wait the run waiting on a ticket
 * @param wait.key the run's ticket
 * @param wait.on the ticket the run waits on
 * @param wait.since when the wait began, as `context.now` tells it
 * @param read what the tracker says of the ticket and its pull requests
 */
function endWaitIfEnded(context: PoolContext, { key, on, since }: ReturnType<typeof ticketWaits>[number], read: TicketWaitRead): void {
  const why = endedBecause({ state: read.states.get(on), pulls: read.pulls.get(on), known: read.known, waited: context.now() - since });
  if (why === null) return;
  update(context, (queue) => ticketWaitEnded(queue, key, { why, now: context.now() }));
  log(`${key}: ${on} ${why}, so the run's wait on it is over and a round is queued`);
}

/**
 * Why the wait on a ticket has ended, in words, or null when it has not: its pull request merged, every pull request it had closed unmerged, the tracker completed or canceled it, marked it a duplicate or has no such ticket, or the wait ran `WAIT_LIMIT_MS`. `state` is
 * undefined for a ticket the tracker did not list; `known` is whether the tracker could say so at all.
 * @param read the ticket's state and its pull requests' states, and how long the run has waited
 * @param read.state the ticket's state in the tracker, undefined when it did not list the ticket
 * @param read.pulls the states of the ticket's pull requests, when the tracker says
 * @param read.known whether the tracker could say if the ticket is listed at all
 * @param read.waited how long the run has waited, in milliseconds
 */
function endedBecause(read: EndedRead): string | null {
  const { state, pulls, known, waited } = read;
  if (arePullsMerged(pulls)) return "merged its pull request";
  if (state === "completed") return "was completed";
  if (state === "canceled") return "was canceled";
  if (state === "duplicate") return "was marked a duplicate";
  const closed = Object.values(pulls ?? {});
  if (closed.length > 0 && closed.every((each) => each === "closed")) return "had its pull requests closed without a merge";
  if (known && state === undefined && pulls === undefined) return "is not in the tracker";
  return waited >= WAIT_LIMIT_MS ? "has not merged in a week" : null;
}
