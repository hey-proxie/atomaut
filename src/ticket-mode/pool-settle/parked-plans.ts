// @ts-check

/** Plans parked for a person, checked again on a new release: the parked card's check, its attach, and a fresh planning run for it. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { escalationItem } from "../decisions/escalation.ts";
import { narrowingStop } from "../narrowed-lines/narrowing-check.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, isPlanning, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { hasSendBacksLeft } from "../pool-ticket-text/pool-plan-send-back.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { type Entry, replace } from "../queue/queue-entries-and-outcomes.ts";
import { unpark } from "../queue/queue-transitions.ts";
import { movedRecordsOf } from "../queue/ticket-reads/queue-ticket-text.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { OUTCOME_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";
import type { RefusedOnRelease } from "./parked-plans.types.ts";
import { entryOf } from "./plan-attach.ts";
import type { HandedBackOutcome, MovedFiles } from "./plan-attach.types.ts";
import { ATTACH_FAILED, NO_PLANS } from "./plan-attach-words.ts";
import { checksFor, planFiles, sentBackRefusal } from "./plan-file-checks.ts";
import { attachTaken, canTakePlans } from "./plan-writes.ts";
import { parseOutcome } from "./pool-outcome.ts";
import { copyRefusedPlan } from "./pool-replan-once.ts";
import { settleFailed, whileHolding } from "./run-end.ts";

/**
 * A PLAN REFUSAL PARKED BEFORE THE BOARD COULD ROUTE IT IS SETTLED AGAIN (A11-487). {@link settleRefusedPlan} decides once, as the plan is settled, so a card it parked on older code (A11-473's, before A11-484 sent a fixable
 * refusal back to the planner) waited on a person for ever, naming no item of the escalation list. Each pass reads the finished single-ticket planning runs whose `needs-human` names no item, whose outcome file still says the
 * planner wrote `planned` (so the board, not the planner, ended the run) and whose plan folder still holds files, and checks the plan again with this release's checks, once per release ({@link releaseOf}): a plan the board
 * now takes is attached and the ticket queued to be worked; one refused for a reason the planner can fix, with send-backs left, queues a fresh planning run with the refusal in its brief ({@link replanRefused}); any other stays as
 * it is. Returns null when no card is due, so a quiet pass takes no turn of the event loop (A11-282).
 * @param context the pool
 */
export function resettleRefusedPlans(context: PoolContext): Promise<void> | null {
  const release = releaseOf(context);
  const due = context.store.get().entries.filter((entry) => entry.resettledOn !== release && isParkedRefusal(context, entry, release));
  if (due.length === 0) return null;
  return resettleEach(context, due, release);
}

/** Settles the `due` runs of `context` again on `release`, all at once; one that fails is said and stops no other. */
async function resettleEach(context: PoolContext, due: readonly Entry[], release: string): Promise<void> {
  await Promise.all(due.map(async (entry) => {
    const settled = await attemptAsync(() => resettle(context, entry, release));
    if (!settled.ok) settleFailed(entry)(settled.error);
  }));
}

/**
 * The board release this instance runs: its version folder's name, else the folder itself, as a run's pin names the release it started on.
 * @param context the pool
 */
const releaseOf = (context: PoolContext): string => {
  const pin = toolPinOf(context);
  return pin.toolVersion ?? pin.toolRoot;
};

/**
 * The plan folder of ticket `key`.
 * @param context the pool
 * @param key the ticket's key
 */
const planDirectoryOf = (context: PoolContext, key: string): string => join(ticketDirectory(context.settings, key), PLAN_DIR);

/**
 * Whether `entry` is a finished planning run of one ticket, neither a batch's nor a talk session a person holds.
 * @param context the pool
 * @param entry the run
 */
const isSingleFinishedPlanning = (context: PoolContext, entry: Entry): boolean => entry.phase === "finished" && entry.batch === undefined && entry.talk !== true && isPlanning(context, entry);

/** The words of the two ends of a planning run that are not a refusal of its plan: the tracker refused or failed the attach ({@link attachFailed}), or takes no plans. Neither is checked again. */
const NOT_A_REFUSAL = [ATTACH_FAILED, NO_PLANS];

/**
 * Whether `entry` is a single-ticket planning run the board ended on a refusal of its plan, as a Needs-you card naming no item of the escalation list, with its plan files still there, and not being settled now. A card
 * that still holds its workspace is left to whoever may be answering it there, unless an older release parked it (A11-473's); a talk session is a person's.
 * @param context the pool
 * @param entry the finished planning run
 * @param release the board release this instance runs
 */
function isParkedRefusal(context: PoolContext, entry: Entry, release: string): boolean {
  const { outcome } = entry;
  if (!isSingleFinishedPlanning(context, entry) || outcome?.kind !== "needs-human") return false;
  const isNotRefusal = outcome.unreadable === true || escalationItem(outcome.escalation) !== undefined || NOT_A_REFUSAL.some((words) => outcome.reason.startsWith(words));
  if (isNotRefusal) return false;

  if (entry.workspace !== undefined && (entry.toolVersion ?? entry.toolRoot) === release) return false;
  const { name, dir: directory } = runPlace(context, entry);
  const planDirectory = planDirectoryOf(context, entry.ticket.key);
  return !context.attaching.has(name) && didWritePlanned(directory) && existsSync(planDirectory) && readdirSync(planDirectory).length > 0;
}

/** Whether the outcome file in `directory` says `planned`: the planner's own last word, which the board then ended the run over. */
function didWritePlanned(directory: string): boolean {
  const path = join(directory, OUTCOME_FILE);
  return existsSync(path) && parseOutcome(readFileSync(path, "utf8")).kind === "planned";
}

/**
 * Whether the card `entry` is still the one parked: nobody retried, dismissed or answered it meanwhile.
 * @param context the pool
 * @param entry the parked card as it was read
 */
const isStillParked = (context: PoolContext, entry: Entry): boolean => {
  const now = entryOf(context, entry.ticket.key);
  return now?.phase === "finished" && now.finishedAt === entry.finishedAt;
};

/**
 * Check the parked card `entry`'s plan again on `release`, recorded first, so the card is checked once per release whatever the check finds.
 * @param context the pool
 * @param entry the parked card
 * @param release the board release this instance runs
 */
async function resettle(context: PoolContext, entry: Entry, release: string): Promise<void> {
  const key = entry.ticket.key;
  update(context, (queue) => replace(queue, key, (each) => ({ ...each, resettledOn: release })));
  await whileHolding(context, entry, async () => {
    const closed = closedWorkOf(ticketDirectory(context.settings, key));
    const found = planFiles(planDirectoryOf(context, key), checksFor(runPlace(context, entry).dir, key, { given: entry.findingsGiven, read: entry.briefedAgainst, ticket: entry.ticket, closed }));

    if (!("refusal" in found)) return attachParked(context, entry, found);
    if (sentBackRefusal(entry, found) === null || !hasSendBacksLeft(context, entry)) return log(`${key}'s parked plan is still refused on ${release} (${found.refusal}), so its card stays as it is`);
    replanRefused(context, entry, { refusal: found.refusal, release });
  });
}

/**
 * Attach the parked card `entry`'s plan, which the board takes now. A tracker that fails the attach leaves the card as it is until the next release: it is never asked again on every pass.
 * @param context the pool
 * @param entry the parked card
 * @param found the plan the board takes, with its files and moves
 */
async function attachParked(context: PoolContext, entry: Entry, found: MovedFiles): Promise<void> {
  const key = entry.ticket.key;
  if (!canTakePlans(context)) return log(`${key}'s parked plan passes the board's checks, but this tracker takes no plans: its card stays as it is`);
  const attached = await attemptAsync(async () => {
    const stop = found.narrowings.length === 0 ? null : await narrowingStop(context, key, found.narrowings);
    if (stop !== null) return keepParked(context, entry, stop);
    await attachTaken(context, entry, { found, taking: { current: () => isStillParked(context, entry), ends: () => new Map() } });
    log(`${key}'s parked plan passes this release's checks: it is attached and the ticket queued to be worked`);
  });
  if (!attached.ok) log(`${key}'s parked plan could not be attached (${messageOf(attached.error)}), so its card stays as it is until the next release`);
}

/**
 * Leave the parked card `entry`, whose plan narrows what only a person may, or could not be checked: a plan judged to give up what the ticket is for is shown under that item, and one not judged is checked again on the next release.
 * @param context the pool
 * @param entry the parked card
 * @param stop why the plan is not attached
 */
function keepParked(context: PoolContext, entry: Entry, stop: HandedBackOutcome): void {
  const key = entry.ticket.key;
  if (stop.escalation !== undefined && isStillParked(context, entry)) update(context, (queue) => replace(queue, key, (each) => ({ ...each, outcome: stop })));
  log(`${key}'s parked plan is not attached (${stop.reason})`);
}

/**
 * Queue a fresh planning run of the parked card `entry`'s ticket, whose plan the board refuses for a reason the planner can fix (A11-487): its plan files are copied for the planner, who is briefed with `refusal`, and a
 * workspace the card still holds is closed, since its planner finished long ago and a fresh one reads the same plan and the same words. The fresh run carries `release`, so a card it parks on again in this release stays as
 * it is: a pane that never takes a prompt gets one fresh planner per release, never one per pass.
 * @param context the pool
 * @param entry the parked card
 * @param refused the refusal, with the board release this instance runs
 * @param refused.refusal the words of the refusal
 * @param refused.release the board release this instance runs
 */
function replanRefused(context: PoolContext, entry: Entry, { refusal, release }: RefusedOnRelease): void {

  const key = entry.ticket.key;
  const copies = copyRefusedPlan(context, key);
  if (entry.workspace !== undefined) closeWorkspaceLater(context, entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  update(context, (queue) => replace(retry(unpark(queue, key), key, { now: context.now(), why: "replan" }), key, ({ planHeld: _older, ...each }) => ({ ...each, ...movedRecordsOf(entry), previousPlan: copies, planRefused: refusal, resettledOn: release })));
  log(`${key}'s parked plan is refused for a reason its planner can fix (${refusal}), so a fresh planning run is queued with the refusal in its brief`);
  context.wake.run();
}
