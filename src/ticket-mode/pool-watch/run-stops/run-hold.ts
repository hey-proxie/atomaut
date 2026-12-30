/** The holds a running run takes before its dialogs: Claude allowance, which waits for the reset, and a login prompt. */
// @ts-check

import { readAllowance } from "../../claude-account/allowance.ts";
import { holdAllowance, isHoldChanging, releaseAllowance, reportUntoldReset } from "../../claude-account/allowance/hold.ts";
import { resumeAfterReset } from "../../claude-account/allowance/resume.ts";
import { watchLogin } from "../../claude-account/claude-login-hold.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, runMembers, runPlace, update, updateEach } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { holdStarts, releaseStarts } from "../../queue-store/queue/allowance-hold.ts";
import { isStillRunning } from "../run-state.ts";
import type { RunWatch } from "../run-state.types.ts";
import type { HoldSpentInput, RunPause } from "./run-hold.types.ts";


/**
 * A running run's hold before its dialogs: out of Claude allowance a worker waits for the reset (A11-434) -- its limit menu is no dialog for a person, and
 * its idle agent has not stopped -- and a login prompt or a run that ended meanwhile holds it here too.
 * @param context the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, and whether it is held out of allowance
 */
export async function pauseRunForHold(context: PoolContext, run: RunWatch, seen: string): Promise<RunPause> {
  const isSitting = !["working", "idle", "done"].includes(seen);
  const outOfAllowance = await didWatchAllowance(context, run.entry, seen);
  const waitingForReset = outOfAllowance && isSitting;
  if (waitingForReset || !isStillRunning(context, run.entry.ticket.key)) return { done: true, outOfAllowance };
  const atLogin = await watchLogin(context, run.entry, seen);
  if (atLogin || !isStillRunning(context, run.entry.ticket.key)) return { done: true, outOfAllowance };
  return { done: false, outOfAllowance };
}

/**
 * Read whether a running run's worker is out of Claude allowance, on the status this pass read, and hold or release it as Waiting: allowance on every member of the run (A11-434). Each change is logged once.
 * A run held holds every start until its reset, and is resumed once the reset has passed (`resumeAfterReset`). True while it is held: the caller neither ends it nor treats its limit menu as a dialog.
 * What cannot be read now keeps the hold the run has, and only a read that says the allowance is not spent drops it.
 * The allowance is the account's, not the run's: a run that answered again says it is back for every run, so the hold on starts goes with it, and no other run starts until the reset.
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function didWatchAllowance(context: PoolContext, entry: Entry, seen: string): Promise<boolean> {
  const read = await readAllowance(context, entry, { place: runPlace(context, entry), seen });
  const current = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  if (current?.phase !== "running") return false;
  if (read.state === "unknown") return isAllowanceUnread(context, current, seen);
  if (read.state === "clear") return isStillOutOfAllowance(context, current, seen);
  return didHoldSpentAllowance(context, { entry, current, seen, spent: read.spent });
}

async function isAllowanceUnread(context: PoolContext, current: Entry, seen: string): Promise<boolean> {
  if (current.allowance !== undefined) await resumeAfterReset(context, current, { place: runPlace(context, current), seen });
  return current.allowance !== undefined;
}

function isStillOutOfAllowance(context: PoolContext, current: Entry, seen: string): boolean {
  if (current.allowance === undefined) return false;
  const who = current.batch ?? current.ticket.key;
  reportUntoldReset(context, current, seen);
  updateEach(context, runMembers(context, current), releaseAllowance);
  update(context, releaseStarts);
  log(`${who} is no longer out of Claude allowance: its hold and the hold on starts are dropped`);
  return false;
}

async function didHoldSpentAllowance(context: PoolContext, { entry, current, seen, spent }: HoldSpentInput): Promise<boolean> {
  const who = entry.batch ?? entry.ticket.key;
  if (current.allowance === undefined) log(`${who} is out of Claude allowance until ${new Date(spent.until).toISOString()}: held as Waiting: allowance, not ended ("${spent.text}")`);
  const at = context.now();
  if (isHoldChanging(current, spent)) updateEach(context, runMembers(context, current), (queue, member) => holdAllowance(queue, member, { spent, now: at }));
  const queue = context.store.get();
  if (holdStarts(queue, spent) !== queue) update(context, (latest) => holdStarts(latest, spent));
  const held = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  if (held?.allowance !== undefined) await resumeAfterReset(context, held, { place: runPlace(context, held), seen });
  return true;
}
