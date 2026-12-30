// @ts-check

import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { tellPaperworkHold } from "../../paperwork/waiting-note.ts";
import { startOwedReviews } from "../../pool-reviewers/pool-wait-own-review.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { isSameRun, messageOf, runPlace } from "../pool-state.ts";
import { didTellMerged } from "./pool-wait-merged.ts";
import type { Troubles } from "./pool-wait-pulls.types.ts";
import { troublesOf, watchedPulls } from "./pool-wait-pulls/pull-troubles.ts";
import { endOnStandingBlock } from "./pool-wait-pulls/standing-block.ts";
import { isStillWaiting } from "./pool-wait-pulls/still-waiting.ts";
import { tellWorkerAndRecord } from "./pool-wait-pulls/tell-worker.ts";

/** The least time between two reads of the pull requests of one run: one minute, as the wait's own reads are. */
const READ_EVERY_MS = 60_000;

/**
 * Whether the pull requests of a run were read less than {@link READ_EVERY_MS} ago.
 * @param last when they were last read, if ever
 * @param at the time now
 */
const wasReadRecently = (last: number | undefined, at: number): boolean => last !== undefined && at - last < READ_EVERY_MS;

/**
 * Whether a run's agent sits at a prompt on a `working` note: the only run this watch reads for.
 * @param entry the run
 * @param seen the agent's state as herdr reports it
 */
const isIdleOnWorkingNote = (entry: Entry, seen: string): boolean => entry.phase === "running" && entry.working !== undefined && (seen === "idle" || seen === "done");

/**
 * Watch the pull requests an idle run waits on or opened. Called for a running run on each pass that finds its agent idle or done with a `working` note; at most one read a minute. The worker is told, with one prompt for all of them, of every
 * pull request that has trouble at a head it has not been told of; a prompt herdr refuses is offered again on the next read. A read that sends no such prompt tells the worker what paperwork holds back its own pull requests (HEY-415, `paperwork/waiting-note.ts`). A review asking for changes that has stood for {@link WAITED_BLOCK_MINUTES} minutes, unless the run's declared wait holds it off (HEY-495, `review-waits/`), gets the run one fresh agent, and after that ends the run `needs-human`, naming
 * the pull request and what was done, so it reads Needs you. A pull request that is clear of its trouble drops its record.
 * The feedback watch reads the pull requests of finished runs only, so a run that has not finished gets this watch.
 * The host's reads answer a promise, so the pass does not hold for them, and a read still under way is not started again.
 * @param context the pool's context
 * @param entry the running run
 * @param seen the agent's state as herdr reports it
 */
export function watchWaitedPulls(context: PoolContext, entry: Entry, seen: string): void {
  const { now, pullReadAt, waitReading } = context;
  if (!isIdleOnWorkingNote(entry, seen)) return;
  const place = runPlace(context, entry);
  const last = pullReadAt.get(place.name);
  if (waitReading.has(place.name) || !hasPullsToRead(entry, context.store.get().entries) || wasReadRecently(last, now())) return;
  pullReadAt.set(place.name, now());
  waitReading.add(place.name);
  settleReading(context, entry, place.name);
}

/**
 * Reads and tells the pull requests a run waits on, and frees the name for the next read whatever the outcome.
 * @param context the pool
 * @param entry the run that waits
 * @param name the place the run's reading is held under
 */
async function settleReading(context: PoolContext, entry: Entry, name: string): Promise<void> {
  const { waitReading } = context;
  try {
    await readAndTell(context, entry);
    readAnswered(context, `wait ${entry.ticket.key}`);
  } catch (error) {
    readMissed(context, { key: `wait ${entry.ticket.key}`, service: "github", words: `${entry.ticket.key}: the pull requests it waits on could not be watched (${messageOf(error).split("\n", 1)[0]}); the next watch asks again`, undone: "the pull requests runs wait on are not watched" });
  } finally {
    waitReading.delete(name);
  }
}

/**
 * Whether an idle run has a pull request to look at: one the watch reads over the runs `entries`, or one of its own that may be held for paperwork (HEY-415).
 * @param entry the running run
 * @param entries the board's runs
 */
const hasPullsToRead = (entry: Entry, entries: readonly Entry[]): boolean => watchedPulls(entry, entries).size > 0 || openPulls(entry).length > 0;

/**
 * One read of the pull requests an idle run waits on, and what follows from it: the review its own pull request is owed, the prompt, the record, and the hour's end. The run is read again from the store after the reads, since it may have moved on while the host answered.
 * A pull request the run opened and waits on to merge is asked a reviewer once it is open, green and unreviewed (`pool-wait-own-review.ts`): a `working` note is no result outcome, so the board's lists give it none. A block then reaches the worker as
 * the trouble below, and an approval arms the merge that ends the wait.
 * Only the run that was read is ended, and only while it is running, since the prompt is asked of herdr without holding the loop.
 * @param context the pool's context
 * @param started the run as it was when its pull requests were read
 */
async function readAndTell(context: PoolContext, started: Entry): Promise<void> {
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  if (!isLoginRead(context, self)) return;
  const troubles = await troublesOf(context, started, self);
  const entry = context.store.get().entries.find((each) => each.ticket.key === started.ticket.key);
  if (entry === undefined || !isStillWaiting(context, entry)) return;
  startOwedReviews(context, entry, troubles.reads);
  if (!(await didTellMerged(context, entry, troubles.reads))) await actOnTroubles(context, entry, troubles);
}

/** Tell the worker of `entry` its `troubles`, act on a review that has stood too long, and else say what paperwork holds it, all on `context`. */
async function actOnTroubles(context: PoolContext, entry: Entry, troubles: Troubles): Promise<void> {
  const { fed, prompted } = await tellWorkerAndRecord(context, entry, troubles);
  const isActed = await endOnStandingBlock({ context, entry, troubles, fed });
  if (prompted || isActed) return;
  await tellPaperworkHold({ context, entry, reads: troubles.reads, isStillWaiting: () => isSameRun(context, entry) && isStillWaiting(context, entry) });
}

/** Tells the rule of repeated reads of `context` whether the account the workers use (`self`) was read. */
function isLoginRead(context: PoolContext, self: string | null): self is string {
  const key = "own-login waits";
  if (self !== null) {
    readAnswered(context, key);
    return true;
  }
  readMissed(context, { key, service: "github", words: "the GitHub account the workers use could not be read, so no pull request a run waits on was checked", undone: "the pull requests runs wait on are not watched" });
  return false;
}
