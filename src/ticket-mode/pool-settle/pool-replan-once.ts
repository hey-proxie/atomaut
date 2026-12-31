// @ts-check
/**
 * One fresh planning run before the board parks a plan that could not be attached (A11-492, F4 of `docs/human-waits.md`).
 *
 * A PLANNING RUN WHOSE PLAN NEVER REACHED THE TICKET PARKED FOR A PERSON ALTHOUGH NOTHING ON THE ESCALATION LIST WAS INVOLVED: the tracker refused the attach or it ran out of tries, the planner wrote nothing, or the board
 * refused the plan for a reason the planner could not fix, past the send-backs, or when the planner could not be prompted. Each of those sites now asks here first: the plan the run left is copied for the planner, the run's
 * agent is closed, and the ticket is queued again as a planning run of its own, whose brief quotes the board's or the tracker's words (`planRefused`). Once per ticket (`fresh-planner` in `fallback-once.ts`); the second time,
 * the caller parks the run as it always did. A plan that states a conflict with a person's decision is never re-planned: it names the `contradicts` item instead.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

import { PREVIOUS_PLAN_DIR } from "../brief-text/brief-ticket-text.ts";
import { isFallbackLeft, withFallback } from "../outside-calls/fallback-once.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetRun, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { closeReplaced, doesBoardOwnRun, isAnsweredByPerson, isReplaceable } from "../pool-resume/pool-fresh-agent.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { find, replace } from "../queue/queue-entries-and-outcomes.ts";
import { requeueStopped } from "../queue/queue-pins.ts";
import { unpark } from "../queue/queue-transitions.ts";
import { movedRecordsOf } from "../queue/ticket-reads/queue-ticket-text.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { PLAN_DIR, QUESTION_FILE } from "../worker-files/worker-files.ts";
import { PLAN_FILE_BYTES } from "./pool-outcome.ts";
import type { FreshPlanner, PlanCopy } from "./pool-replan-once.types.ts";
import { recordReplacedRound } from "./round-records.ts";

/**
 * Queue a fresh planning run of the single-ticket planning run `entry` in its place, once per ticket (A11-492): the plan it left is copied for the new planner, its agent's round is recorded and its workspace closed, and the
 * ticket is queued again as a planning run with no session to resume, briefed with `refusal`. `context` is the pool's; the run is judged as the store holds it now. True when it was; false when the ticket has used its fresh
 * planner, or the run is not one the board may replace, and the caller parks it as it did.
 * @param context the pool's context, which holds the queue
 * @param entry the single-ticket planning run
 * @param refusal the board's or the tracker's words for why the plan did not attach
 */
export function didReplanOnce(context: PoolContext, entry: Entry, refusal: string): boolean {
  const key = entry.ticket.key;
  const live = find(context.store.get(), key);
  if (live === undefined || !isReplannable(live)) return false;
  const copies = copyRefusedPlan(context, key);
  endReplaced(context, live);
  update(context, (queue) => requeueFreshPlanner(queue, key, { copies, refusal, at: context.now() }));
  log(`${key}: ${refusal}, so a fresh planning run is queued with that in its brief, once, instead of parking it for a person`);
  context.wake.run();
  return true;
}

/**
 * The planning run `live`, which a fresh planner replaces, ended in the pool: a live agent's round recorded, as any round's end is, its workspace closed and the pool's record of the run forgotten.
 * @param context the pool's context
 * @param live the planning run the fresh planner replaces
 */
function endReplaced(context: PoolContext, live: Entry): void {
  if (live.phase === "running") recordReplacedRound(context, live);
  closeReplaced(context, live);
  forgetRun(context, runPlace(context, live).name);
}

/**
 * Whether the single-ticket planning run `entry` may be re-planned: its ticket has its fresh planner left, and it is a live run the board may replace (`isReplaceable`), or a finished one of the board's own, such as a run whose
 * unreadable outcome was corrected to `planned`, which has no planner to replace. PURE.
 */
const isReplannable = (entry: Entry): boolean =>
  isFallbackLeft(entry, "fresh-planner") && (entry.phase === "running" ? isReplaceable(entry) : entry.phase === "finished" && doesBoardOwnRun(entry));

/**
 * Whether the batch member `member`, whose plan its batch's run could not attach, gets a fresh planning run of its own (A11-492): its ticket has its fresh planner left, and the run is no talk session, no wait cycle's planner
 * round, and no run a person answered. PURE.
 */
export const isFreshPlannerLeft = (member: Entry): boolean => isFallbackLeft(member, "fresh-planner") && member.talk !== true && member.cycleRound === undefined && !isAnsweredByPerson(member);

/**
 * Ticket `key` in `queue` queued again as a planning run of its own with a fresh planner (A11-492), at `at`: with no session to resume, the fresh planner's fallback recorded as taken, and `copies` and `refusal` for its
 * brief. A live run is stopped and queued where it was, out of any batch, so a batch member is planned alone; a finished one is retried, which plans it alone too. A ticket that has used its fresh planner, or a run that
 * cannot be queued again, is left as it is. PURE.
 */
export function requeueFreshPlanner(queue: Queue, key: string, { copies, refusal, at }: FreshPlanner): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isFallbackLeft(entry, "fresh-planner")) return queue;
  const record: Partial<Entry> = { ...withFallback({ fallbacks: entry.fallbacks }, "fresh-planner"), previousPlan: copies.length > 0 ? copies : entry.previousPlan ?? copies, planRefused: refusal, planHeld: undefined, ...movedRecordsOf(entry) };
  if (entry.phase !== "finished") return requeueStopped(queue, key, { now: at, why: "fallback", record, drops: ["session", "batch"] });
  const retried = retry(unpark(queue, key), key, { now: at, why: "fallback" });
  return find(retried, key)?.phase === "queued" ? replace(retried, key, (each) => ({ ...each, ...record })) : queue;
}

/**
 * The plan files in `from` (ticket `key`'s plan folder, under the pool `context`'s state, when not given), copied into the ticket's `previous-plan` folder where a fresh planner reads them: its own plan folder
 * is emptied as it starts. Returns the copies. The unattended planner made `from` and everything in it, so only a plain folder is read, and only its plain markdown files of 1 MB or less are copied: a link is never followed.
 * A planner that wrote nothing has nothing copied.
 * @param context the pool's context, which gives the settings
 * @param key the ticket's key
 * @param from the folder the refused plan is read from
 */
export function copyRefusedPlan(context: PoolContext, key: string, from: string = join(ticketDirectory(context.settings, key), PLAN_DIR)): string[] {
  return copyPlainFiles({ key, from, to: join(ticketDirectory(context.settings, key), PREVIOUS_PLAN_DIR) });
}

/**
 * The plain plan files of the folder `copy` names as `from`, when it is a plain folder, copied into its `to`, over a file of the same name there. Returns the copies. A folder the board cannot read or write, or a file it cannot copy,
 * gives the copies made before it failed, and the log says so: the fresh planner is still briefed with the board's words, which name the folder, and the run is never left settling the same plan on every pass.
 * @param copy the folder to copy from, the folder to copy into and the ticket's key
 * @param copy.key the ticket's key
 * @param copy.from the folder to copy from
 * @param copy.to the folder to copy into
 */
function copyPlainFiles(copy: PlanCopy): string[] {
  const copies: string[] = [];
  try {
    for (const name of planFilesIn(copy)) copies.push(copied(copy, name));
    return copies;
  } catch (error) {
    return partOf(copy, copies, error);
  }
}

/**
 * The file `name` of the folder `from`, copied into the folder `to`; returns the copy's path.
 * @param copy the folder to copy from and the folder to copy into
 * @param copy.from the folder to copy from
 * @param copy.to the folder to copy into
 * @param name the file's name in the folder `from`
 */
function copied({ from, to }: PlanCopy, name: string): string {
  rmSync(join(to, name), { force: true });
  copyFileSync(join(from, name), join(to, name));
  return join(to, name);
}

/**
 * The `copies` made of the folder `from` before `error` stopped the copy, said on the log for ticket `key`.
 * @param copy the folder copied from and the ticket's key
 * @param copy.key the ticket's key
 * @param copy.from the folder copied from
 * @param copies the copies made before the copy failed
 * @param error what stopped the copy
 */
function partOf({ key, from }: PlanCopy, copies: string[], error: unknown): string[] {
  log(`${key}: the plan in ${from} could not be copied for its fresh planner (${messageOf(error)}), so it is briefed with ${copies.length === 0 ? "none of it" : "what was copied"}`);
  return copies;
}

/**
 * The names of the plain plan files in the folder `from`, none when it is no plain folder, with the folder `to` made for their copies.
 * @param copy the folder to read from and the folder to make for the copies
 * @param copy.from the folder to read from
 * @param copy.to the folder to make for the copies
 */
function planFilesIn({ from, to }: PlanCopy): string[] {
  mkdirSync(to, { recursive: true });
  return isPlainFolder(from) ? readdirSync(from).toSorted((left, right) => Number(left > right) - Number(left < right)).filter((name) => isPlainPlanFile(join(from, name))) : [];
}

/** Whether `path` is a folder that is no link. */
const isPlainFolder = (path: string): boolean => existsSync(path) && lstatSync(path).isDirectory();

/** Whether `path` is a plain markdown file of 1 MB or less, as a plan's files must be, and no planner's question (`QUESTION.md`), which is a person's and no plan. */
function isPlainPlanFile(path: string): boolean {
  const info = lstatSync(path);
  return info.isFile() && path.endsWith(".md") && basename(path) !== QUESTION_FILE && info.size <= PLAN_FILE_BYTES;
}
