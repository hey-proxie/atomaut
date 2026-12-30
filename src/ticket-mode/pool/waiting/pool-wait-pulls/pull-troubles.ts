// @ts-check
/**
 * The pull requests an idle worker waits on or opened, read from the code host, and the trouble each shows.
 */

import type { PullFeedback } from "../../../../plugins/contracts/code-host.ts";
import { isSamePull } from "../../../board-view/pull-url.ts";
import { openPulls, pullsOf } from "../../../board-view/view-types-and-filters.ts";
import { withoutHeldJobs } from "../../../merge-holds/ask.ts";
import { recordedHolds } from "../../../merge-holds/store.ts";
import { readFeedbackOf } from "../../../pull-reading/read-feedback.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../../../repeated-reads/board-reads.ts";
import { withoutUnacquired } from "../../../unacquired-jobs/pull.ts";
import { troubleOf } from "../../../wait-on/wait-pulls.ts";
import type { PullTrouble } from "../../../wait-on/wait-pulls.types.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { messageOf } from "../../pool-state.ts";
import type { Troubles } from "../pool-wait-pulls.types.ts";
import type { FeedbackReadGiven, PullAccount, PullRead, PullReads, WatchedPull } from "./pull-troubles.types.ts";

/**
 * The pull requests of a run read once. A pull request the host could not be asked about is said, and is not read as clear: the next watch asks again.
 * @param context the pool's context
 * @param entry the run
 * @param self the GitHub account the workers use
 */
export async function troublesOf(context: PoolContext, entry: Entry, self: string): Promise<Troubles> {
  const found = new Map<string, PullTrouble>();
  const unread = new Set<string>();
  const reads = new Map<string, PullFeedback>();
  for (const [url, wait] of watchedPulls(entry, context.store.get().entries)) {
    const read = await readOrLogFailure({ context, entry, url, self });
    sortRead({ found, unread, reads }, { url, read, trouble: read === null ? null : troubleOf(url, read, wait) });
  }
  return { found, unread, reads };
}

/**
 * The pull requests to read for an idle worker, by address: those its `working` note waits on, and those it opened that are not known to have merged or closed. A wait `until: "reviewed"` is marked `reviewIsTheWait`, since its review is the wait's own end.
 * So is every pull request of a review round that asks the person's session about a finding it cannot meet (`contradicts`): the block is what it asked about, so the board neither prompts it for that block nor ends it for standing on it.
 * One it waits on to merge that is a blocker's ({@link blockerPulls}) is not watched: its review and checks are the blocker's run's to answer (HEY-529).
 * @param entry the running run
 * @param entries the board's runs
 */
export function watchedPulls(entry: Entry, entries: readonly Entry[]): ReadonlyMap<string, WatchedPull> {
  const waits = entry.working?.waits ?? [];
  const asked = entry.review !== undefined && waits.some((wait) => wait.kind === "session" && wait.escalation === "contradicts");
  const blockers = blockerPulls(entry, entries);
  const waited = waits.flatMap((wait) => (wait.kind === "pullRequest" && !(wait.until === "merged" && blockers.has(wait.url)) ? [[wait.url, { reviewIsTheWait: asked || wait.until === "reviewed" }] as const] : []));
  const opened = openPulls({ opened: entry.opened }).filter(({ url }) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");
  return new Map([...opened.map(({ url }) => [url, { reviewIsTheWait: asked }] as const), ...waited]);
}

/** The pull requests of the blockers of the run `entry`: those last read with its blockers, and those of a blocker's run among `entries`, which may have opened since this run started. */
function blockerPulls(entry: Entry, entries: readonly Entry[]): ReadonlySet<string> {
  const { blockers = [] } = entry;
  const listed = blockers.flatMap(({ pulls = {} }) => Object.keys(pulls));
  const runs = entries.filter(({ ticket }) => blockers.some(({ key }) => key === ticket.key));
  return new Set([...listed, ...runs.flatMap((run) => pullsOf(run)).map(({ url }) => url)]);
}

/**
 * Read one pull request for the wait; a read that fails is said in the log and comes back as null.
 * @param options what the read needs
 * @param options.context the pool's context
 * @param options.entry the run that waits: a pull request of its own is read without the jobs no runner took (HEY-394)
 * @param options.url the pull request
 * @param options.self the GitHub account the workers use
 */
async function readOrLogFailure({ context, entry, url, self }: FeedbackReadGiven): Promise<PullFeedback | null> {
  const key = `wait-pull ${entry.ticket.key} ${url}`;
  try {
    return await answeredForWait(context, entry, { url, self });
  } catch (error) {
    readMissed(context, { key, service: "github", words: `${entry.ticket.key}: ${url} could not be read for the wait (${messageOf(error).split("\n", 1)[0]}); the next watch asks again`, undone: "the pull requests runs wait on are not watched" });
    return null;
  }
}

/** {@link readForWait}, with a read that answered told to the rule of repeated reads. It reads for the run `entry`, as `account`, on the board of `context`. */
async function answeredForWait(context: PoolContext, entry: Entry, account: PullAccount): Promise<PullFeedback | null> {
  const read = await readForWait(context, entry, account);
  if (read !== null) readAnswered(context, `wait-pull ${entry.ticket.key} ${account.url}`);
  return read;
}

/** The feedback on `url` of the board of `context`, read as `self`, as the wait of `entry` is told of it. */
async function readForWait(context: PoolContext, entry: Entry, { url, self }: PullAccount): Promise<PullFeedback | null> {
  const read = await readFeedbackOf(context, url, self);
  if (read === null) return null;
  const isOwn = openPulls(entry).some((pull) => isSamePull(pull.url, url));
  const excused = withoutHeldJobs(recordedHolds(context.settings.stateDir)?.[url], read);
  return isOwn ? withoutUnacquired(context, url, excused) : excused;
}

/**
 * Put one pull request's read into the reads it was read for, and its trouble, if any, into the troubles found.
 * @param sets the maps and set being filled
 * @param sets.found the trouble found for each pull request
 * @param sets.unread the pull requests the host could not be asked about
 * @param sets.reads what the host said of each pull request that was read
 * @param pull the pull request read
 * @param pull.url the pull request
 * @param pull.read what the host said, or null when it could not be asked
 * @param pull.trouble the trouble found in what was read, or null
 */
function sortRead(
  { found, unread, reads }: PullReads,
  { url, read, trouble }: PullRead,
): void {
  if (read === null) unread.add(url);
  else reads.set(url, read);
  if (trouble !== null) found.set(url, trouble);
}
