// @ts-check

/** Plans parked for a person, checked again on a new release: the parked card's check, its attach, and a fresh planning run for it. */
import { type Entry, replace, retry } from "../queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import { forgetRun, isPlanning, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { OUTCOME_FILE, PLAN_DIR } from "../worker-files/worker-files.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { type Move } from "../pool-ticket-text/after-merge-move.ts";
import { sendBacksLeft } from "../pool-ticket-text/pool-plan-send-back.ts";
import { unpark } from "../queue/queue-transitions.ts";
import { parseOutcome } from "./pool-outcome.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { escalationItem } from "../decisions/escalation.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import { copyRefusedPlan } from "./pool-replan-once.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { sentBackRefusal, checksFor, planFiles } from "./plan-file-checks.ts";
import { whileHolding, settleFailed } from "./run-end.ts";
import { attachTaken } from "./plan-writes.ts";
import { entryOf, ATTACH_FAILED, NO_PLANS } from "./plan-attach.ts";

/**
 * A PLAN REFUSAL PARKED BEFORE THE BOARD COULD ROUTE IT IS SETTLED AGAIN (A11-487). {@link settleRefusedPlan} decides once, as the plan is settled, so a card it parked on older code (A11-473's, before A11-484 sent a fixable
 * refusal back to the planner) waited on a person for ever, naming no item of the escalation list. Each pass reads the finished single-ticket planning runs whose `needs-human` names no item, whose outcome file still says the
 * planner wrote `planned` (so the board, not the planner, ended the run) and whose plan folder still holds files, and checks the plan again with this release's checks, once per release ({@link releaseOf}): a plan the board
 * now takes is attached and the ticket queued to be worked; one refused for a reason the planner can fix, with send-backs left, queues a fresh planning run with the refusal in its brief ({@link replanRefused}); any other stays as
 * it is. Returns null when no card is due, so a quiet pass takes no turn of the event loop (A11-282).
 * @param ctx the pool
 */
export function resettleRefusedPlans(ctx: PoolContext): Promise<void> | null {
  const release = releaseOf(ctx);
  const due = ctx.store.get().entries.filter((entry) => entry.resettledOn !== release && isParkedRefusal(ctx, entry, release));
  if (due.length === 0) return null;
  return Promise.all(due.map((entry) => resettle(ctx, entry, release).catch(settleFailed(entry)))).then(() => undefined);
}

/**
 * The board release this instance runs: its version folder's name, else the folder itself, as a run's pin names the release it started on.
 * @param ctx the pool
 */
const releaseOf = (ctx: PoolContext): string => {
  const pin = toolPinOf(ctx);
  return pin.toolVersion ?? pin.toolRoot;
};

/**
 * The plan folder of ticket `key`.
 * @param ctx the pool
 * @param key the ticket's key
 */
const planDirOf = (ctx: PoolContext, key: string): string => join(ticketDir(ctx.settings, key), PLAN_DIR);

/**
 * Whether `entry` is a finished planning run of one ticket, neither a batch's nor a talk session a person holds.
 * @param ctx the pool
 * @param entry the run
 */
const isSingleFinishedPlanning = (ctx: PoolContext, entry: Entry): boolean => entry.phase === "finished" && entry.batch === undefined && entry.talk !== true && isPlanning(ctx, entry);

/** The words of the two ends of a planning run that are not a refusal of its plan: the tracker refused or failed the attach ({@link attachFailed}), or takes no plans. Neither is checked again. */
const NOT_A_REFUSAL = [ATTACH_FAILED, NO_PLANS];

/**
 * Whether `entry` is a single-ticket planning run the board ended on a refusal of its plan, as a Needs-you card naming no item of the escalation list, with its plan files still there, and not being settled now. A card
 * that still holds its workspace is left to whoever may be answering it there, unless an older release parked it (A11-473's); a talk session is a person's.
 * @param ctx the pool
 * @param entry the finished planning run
 * @param release the board release this instance runs
 */
function isParkedRefusal(ctx: PoolContext, entry: Entry, release: string): boolean {
  const { outcome } = entry;
  if (!isSingleFinishedPlanning(ctx, entry)) return false;
  if (outcome?.kind !== "needs-human" || outcome.unreadable === true || escalationItem(outcome.escalation) !== undefined) return false;
  if (NOT_A_REFUSAL.some((words) => outcome.reason.startsWith(words))) return false;
  if (entry.workspace !== undefined && (entry.toolVersion ?? entry.toolRoot) === release) return false;
  const { name, dir } = runPlace(ctx, entry);
  const planDir = planDirOf(ctx, entry.ticket.key);
  return !ctx.attaching.has(name) && wrotePlanned(dir) && existsSync(planDir) && readdirSync(planDir).length > 0;
}

/** Whether the outcome file in `dir` says `planned`: the planner's own last word, which the board then ended the run over. */
function wrotePlanned(dir: string): boolean {
  const path = join(dir, OUTCOME_FILE);
  return existsSync(path) && parseOutcome(readFileSync(path, "utf8")).kind === "planned";
}

/**
 * Whether the card `entry` is still the one parked: nobody retried, dismissed or answered it meanwhile.
 * @param ctx the pool
 * @param entry the parked card as it was read
 */
const stillParked = (ctx: PoolContext, entry: Entry): boolean => {
  const now = entryOf(ctx, entry.ticket.key);
  return now?.phase === "finished" && now.finishedAt === entry.finishedAt;
};

/**
 * Check the parked card `entry`'s plan again on `release`, recorded first, so the card is checked once per release whatever the check finds.
 * @param ctx the pool
 * @param entry the parked card
 * @param release the board release this instance runs
 */
async function resettle(ctx: PoolContext, entry: Entry, release: string): Promise<void> {
  const key = entry.ticket.key;
  update(ctx, (queue) => replace(queue, key, (each) => ({ ...each, resettledOn: release })));
  await whileHolding(ctx, entry, async () => {
    const found = planFiles(planDirOf(ctx, key), checksFor(runPlace(ctx, entry).dir, key, { given: entry.findingsGiven, read: entry.briefedAgainst, ticket: entry.ticket, closed: closedWorkOf(ticketDir(ctx.settings, key)) }));
    if (!("refusal" in found)) return attachParked(ctx, entry, found);
    if (sentBackRefusal(entry, found) === null || !sendBacksLeft(ctx, entry)) return log(`${key}'s parked plan is still refused on ${release} (${found.refusal}), so its card stays as it is`);
    replanRefused(ctx, entry, { refusal: found.refusal, release });
  });
}

/**
 * Attach the parked card `entry`'s plan, which the board takes now. A tracker that fails the attach leaves the card as it is until the next release: it is never asked again on every pass.
 * @param ctx the pool
 * @param entry the parked card
 * @param found the plan the board takes, with its files and moves
 */
async function attachParked(ctx: PoolContext, entry: Entry, found: Readonly<{ files: string[]; moves: Move[] }>): Promise<void> {
  const key = entry.ticket.key;
  if (ctx.source.attachPlan === undefined) return log(`${key}'s parked plan passes the board's checks, but this tracker takes no plans: its card stays as it is`);
  const attached = await attemptAsync(async () => {
    await attachTaken(ctx, entry, { found, taking: { current: () => stillParked(ctx, entry), ends: () => new Map() } });
    log(`${key}'s parked plan passes this release's checks: it is attached and the ticket queued to be worked`);
  });
  if (!attached.ok) log(`${key}'s parked plan could not be attached (${messageOf(attached.error)}), so its card stays as it is until the next release`);
}

/**
 * Queue a fresh planning run of the parked card `entry`'s ticket, whose plan the board refuses for a reason the planner can fix (A11-487): its plan files are copied for the planner, who is briefed with `refusal`, and a
 * workspace the card still holds is closed, since its planner finished long ago and a fresh one reads the same plan and the same words. The fresh run carries `release`, so a card it parks on again in this release stays as
 * it is: a pane that never takes a prompt gets one fresh planner per release, never one per pass.
 * @param ctx the pool
 * @param entry the parked card
 * @param refused the refusal, with the board release this instance runs
 * @param refused.refusal the words of the refusal
 * @param refused.release the board release this instance runs
 */
function replanRefused(ctx: PoolContext, entry: Entry, { refusal, release }: Readonly<{ refusal: string; release: string }>): void {
  const key = entry.ticket.key;
  const copies = copyRefusedPlan(ctx, key);
  if (entry.workspace !== undefined) closeWorkspaceLater(ctx, entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  update(ctx, (queue) => replace(retry(unpark(queue, key), key, { now: ctx.now(), why: "replan" }), key, (each) => ({ ...each, previousPlan: copies, planRefused: refusal, resettledOn: release })));
  log(`${key}'s parked plan is refused for a reason its planner can fix (${refusal}), so a fresh planning run is queued with the refusal in its brief`);
  ctx.wake.run();
}
