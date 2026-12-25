/** The holds a running run takes before its dialogs: Claude allowance, which waits for the reset, and a login prompt. */
// @ts-check

import { log, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { holdAllowance, isHoldChanging, readAllowance, releaseAllowance, resumeAfterReset } from "../claude-account/allowance.ts";
import { holdStarts, releaseStarts } from "../queue-store/queue.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { watchLogin } from "../claude-account/claude-login-hold.ts";
import type { SpentAllowance } from "../../accounts/account-limit-message.types.ts";
import { type RunWatch, stillRunning } from "./run-state.ts";

/** Whether a running run's watch ends here, and whether it is held out of Claude allowance. */
type RunPause = { done: boolean; outOfAllowance: boolean };

/**
 * A running run's hold before its dialogs: out of Claude allowance a worker waits for the reset (A11-434) -- its limit menu is no dialog for a person, and
 * its idle agent has not stopped -- and a login prompt or a run that ended meanwhile holds it here too.
 * @param ctx the pool
 * @param run the run as the queue holds it
 * @param seen the pane's status as it was read
 * @returns whether the run's watch ends here, and whether it is held out of allowance
 */
export async function pauseRunForHold(ctx: PoolContext, run: RunWatch, seen: string): Promise<RunPause> {
  const sitting = !["working", "idle", "done"].includes(seen);
  const outOfAllowance = await watchAllowance(ctx, run.entry, seen);
  const waitingForReset = outOfAllowance && sitting;
  if (!stillRunning(ctx, run.entry.ticket.key) || waitingForReset) return { done: true, outOfAllowance };
  const atLogin = await watchLogin(ctx, run.entry, seen);
  if (!stillRunning(ctx, run.entry.ticket.key) || atLogin) return { done: true, outOfAllowance };
  return { done: false, outOfAllowance };
}

/**
 * Read whether a running run's worker is out of Claude allowance, on the status this pass read, and hold or release it as Waiting: allowance on every member of the run (A11-434). Each change is logged once.
 * A run held holds every start until its reset, and is resumed once the reset has passed (`resumeAfterReset`). True while it is held: the caller neither ends it nor treats its limit menu as a dialog.
 * What cannot be read now keeps the hold the run has, and only a read that says the allowance is not spent drops it.
 * The allowance is the account's, not the run's: a run that answered again says it is back for every run, so the hold on starts goes with it, and no other run starts until the reset.
 * @param ctx the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
async function watchAllowance(ctx: PoolContext, entry: Entry, seen: string): Promise<boolean> {
  const read = await readAllowance(ctx, entry, { place: runPlace(ctx, entry), seen });
  const current = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (current?.phase !== "running") return false;
  if (read.state === "unknown") return unreadAllowance(ctx, current, seen);
  if (read.state === "clear") return clearAllowance(ctx, current, entry.batch ?? entry.ticket.key);
  return holdSpentAllowance(ctx, { entry, current, seen, spent: read.spent });
}

async function unreadAllowance(ctx: PoolContext, current: Entry, seen: string): Promise<boolean> {
  if (current.allowance !== undefined) await resumeAfterReset(ctx, current, { place: runPlace(ctx, current), seen });
  return current.allowance !== undefined;
}

function clearAllowance(ctx: PoolContext, current: Entry, who: string): boolean {
  if (current.allowance === undefined) return false;
  updateEach(ctx, runMembers(ctx, current), releaseAllowance);
  update(ctx, releaseStarts);
  log(`${who} is no longer out of Claude allowance: its hold and the hold on starts are dropped`);
  return false;
}

async function holdSpentAllowance(ctx: PoolContext, { entry, current, seen, spent }: { entry: Entry; current: Entry; seen: string; spent: SpentAllowance }): Promise<boolean> {
  const who = entry.batch ?? entry.ticket.key;
  if (current.allowance === undefined) log(`${who} is out of Claude allowance until ${new Date(spent.until).toISOString()}: held as Waiting: allowance, not ended ("${spent.text}")`);
  const at = ctx.now();
  if (isHoldChanging(current, spent)) updateEach(ctx, runMembers(ctx, current), (queue, member) => holdAllowance(queue, member, { spent, now: at }));
  const queue = ctx.store.get();
  if (holdStarts(queue, spent) !== queue) update(ctx, (latest) => holdStarts(latest, spent));
  const held = ctx.store.get().entries.find((e) => e.ticket.key === entry.ticket.key);
  if (held?.allowance !== undefined) await resumeAfterReset(ctx, held, { place: runPlace(ctx, held), seen });
  return true;
}
