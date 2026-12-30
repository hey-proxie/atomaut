// @ts-check
/** module: telling a held run that its allowance is back, once its reset has passed */
import { atRefusalLevel, isWaitingRefusal } from "../../../herdr-agents/prompt-refusals.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, runMembers, updateEach } from "../../pool/pool-state.ts";
import { offerToAgentAsync } from "../../pool-resume/pool-resume.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { isStillSpent } from "../../queue-store/queue/allowance-hold.ts";
import type { ResumeDue, RunSeen } from "../allowance.types.ts";
import { cancelLimitMenu } from "./limit-menu.ts";
import { remember } from "./remember.ts";

/** What the board tells a held run once its allowance is back (A11-434): carry on where the limit stopped it, and check a declared wait before declaring it again. */
export const ALLOWANCE_BACK_PROMPT = "Your Claude allowance has reset, so the board is resuming you. The limit stopped your last turn, so the step you were on may not have run: "
  + "check where your work stands, carry on from there, and check any wait you declared before you declare it again.";

/** How long after the board resumed a held run it may resume it again: one refused again was resumed before its allowance was back, and is not prompted on every pass. */
export const ALLOWANCE_RETRY_MS = 15 * 60_000;

/** When the board last resumed each run out of allowance, by its herdr name and pool: kept apart from the hold, so a run that worked a moment and was refused again is not prompted at once. */
const resumes = new WeakMap<PoolContext, Map<string, number>>();

/**
 * Resume a run held on the allowance once its reset has passed: its limit menu is cancelled, and it is told to carry on. Its hold stays until its agent is read working or its transcript
 * clear, so a run refused again is held again on what it was refused with. A run with a person at its terminal (a talk session) is theirs to resume, and a run on a dialog other than the limit menu
 * is left to the watch. The time is recorded before herdr is asked, so a pass that overlaps this one does not tell the run twice; a run that ended or was stopped while its pane was read is not told.
 *
 * @param context the pool's context, which sends the prompt
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it
 */
export async function resumeAfterReset(context: PoolContext, entry: Entry, options: RunSeen): Promise<void> {
  const { place, seen } = options;
  const now = context.now();
  if (entry.allowance === undefined || !isDueForResume({ entry, hold: entry.allowance, seen, now, last: resumesOf(context).get(place.name) })) return;
  remember(resumesOf(context), place.name, now);
  if (seen !== "idle" && seen !== "done" && !(await cancelLimitMenu(context, place))) return;
  if (context.store.get().entries.find((queued) => queued.ticket.key === entry.ticket.key)?.phase !== "running") return;
  const refused = await offerToAgentAsync(context, place, ALLOWANCE_BACK_PROMPT);
  noteTelling(context, entry, refused);
  const who = entry.batch ?? entry.ticket.key;
  log(refused === null ? `${who}: its Claude allowance was due back at ${new Date(entry.allowance.until).toISOString()}, so it was told to carry on` : atRefusalLevel(`${who} could not be told its Claude allowance is back: ${refused}`, refused));
}

/** Record on `context` for each ticket of the run of `entry` whether it is still not told: herdr's answer `refused` waits for the agent. Any other refusal has had its error line. */
function noteTelling(context: PoolContext, entry: Entry, refused: string | null): void {
  const mark = refused !== null && isWaitingRefusal(refused) ? markUntold : markTold;
  updateEach(context, runMembers(context, entry), mark);
}

/** The run `key` on `queue`, its hold marked as not yet told. PURE. */
const markUntold = (queue: Queue, key: string): Queue =>
  replace(queue, key, (entry) => (entry.allowance === undefined ? entry : { ...entry, allowance: { ...entry.allowance, untold: true } }));

/** The run `key` on `queue`, its hold no longer marked as not yet told. PURE. */
const markTold = (queue: Queue, key: string): Queue =>
  replace(queue, key, (entry) => (entry.allowance === undefined ? entry : { ...entry, allowance: withoutKeys(entry.allowance, "untold") }));

function resumesOf(context: PoolContext): Map<string, number> {
  const held = resumes.get(context) ?? new Map<string, number>();
  resumes.set(context, held);
  return held;
}

/**
 * Whether a held run is due to be told its allowance is back at `now`: its reset has passed by {@link ALLOWANCE_GRACE_MS}, no person is at its terminal, its agent is not working, and the board did not tell it within
 * {@link ALLOWANCE_RETRY_MS} (`last`). PURE.
 *
 * @param slot the run's entry on the queue, the allowance it is held on, the agent's status as herdr reads it, the clock in milliseconds, and when the board last told the run, if it has
 */
function isDueForResume(slot: ResumeDue): boolean {
  if (slot.entry.talk === true || slot.seen === "working" || isStillSpent(slot.hold.until, slot.now)) return false;
  return slot.last === undefined || slot.now - slot.last >= ALLOWANCE_RETRY_MS;
}
