// @ts-check
/**
 * Bringing up to date the open pull requests of the org's own that no ticket on the queue holds (HEY-31), the second pass of `watchKeptPulls`.
 *
 * THE REVIEWER'S SWEEP READS EVERY OPEN PULL REQUEST, WHATEVER RUN IT HAS (A11-119), AND THE BASE-MERGE SWEEP READ ONLY A TICKET'S, so a pull request no ticket held was reviewed and never brought up to date: a11ign/auth-capture-check#1 sat
 * `CONFLICTING` for a month with no line in the board's log. This pass asks the code host to merge the base in, as `mergeBaseInto` does, for a pull request inside the org's trust line. There is no run to put a round, a card or a run-log event
 * on: a real conflict is said in the board's log, once for each head, and a person decides what becomes of it.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { UpdateBranchResult } from "../../plugins/contracts/code-host/pull-writes.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { baseMergeWords, unheldConflictWords } from "../board-view/pull-requests/base-merge-words.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, runPlace } from "../pool/pool-state.ts";
import { askUpdate } from "../pool-checks/pool-checks.ts";
import { sayOnce } from "../pool-reviewers/rereview-starts/say-once.ts";
import { heldPullUrlsOf } from "../pull-reading/kept-pulls.ts";
import { readOpenedPulls } from "../pull-reading/opened-record.ts";
import { readFeedbackOf } from "../pull-reading/read-feedback.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { configuredUrl, reviewedRepositories } from "../ticketless-pulls/sweep.ts";
import type { WatchedRepositories } from "../ticketless-pulls/sweep.types.ts";
import { MERGE_GRACE_MS, needOf } from "./pool-base-merge/base-update.ts";
import { hasWorkspace } from "./pool-base-merge/run-standing.ts";
import type { Listed, Need, Report } from "./pool-base-merge-unheld.types.ts";


/** The key under which the pool remembers, among the lines it says once, that it said it cannot list. */
const UNLISTABLE = "unheld-unlistable";

/** What `context.baseMerges` holds this pass's memory of `url` under. Not the bare address: a ticket that comes to hold the pull request decides it afresh, and a `held` record of this pass there would read as that ticket's round already decided. */
const memoryKey = (url: string): string => `unheld ${url}`;

/**
 * Bring up to date each open pull request of `repositoriesOf`'s repositories that no ticket on `context`'s queue holds, whose author is inside the org, and that conflicts with its base or is behind it. Does nothing where the code host
 * cannot update a branch, or the repositories cannot be named. A failure is said as this pass's own, not as one of the tickets' sweep it follows. Never rejects.
 */
export async function sweepUnheldPulls(context: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  if (context.codeHost.updateBranch === undefined) return;
  const swept = await attemptAsync(() => bringEachUpToDate(context, repositoriesOf));
  if (!swept.ok) log(`the pull requests no ticket holds could not all be looked at: ${messageOf(swept.error).split("\n", 1)[0]}`);
}

/** The pass itself, over `context` and `repositoriesOf`'s repositories: one pull request after another. */
async function bringEachUpToDate(context: PoolContext, repositoriesOf: WatchedRepositories): Promise<void> {
  const pulls = await unheldPullsOf(context, repositoriesOf);
  if (pulls.length === 0) return;
  const self = context.ownLogin.value ?? await context.ownLogin.readOnce(context.codeHost);
  const key = "own-login unheld";
  if (self === null) return readMissed(context, { key, service: "github", words: "the GitHub account the workers use could not be read, so no pull request that no ticket holds was looked at", undone: "pull requests no ticket holds are not brought up to date" });
  readAnswered(context, key);
  for (const pull of pulls) await bringUpToDate(context, pull, self);
}

/** The open pull requests of `repositoriesOf`'s repositories that no ticket of `context` holds. A repository whose list cannot be read is left for the next sweep. */
async function unheldPullsOf(context: PoolContext, repositoriesOf: WatchedRepositories): Promise<readonly Listed[]> {
  const named = await attemptAsync(() => repositoriesOf(context));
  if (!named.ok) {
    sayUnlistable(context, named.error);
    return [];
  }
  const listed: Listed[] = [];
  for (const repository of named.value) listed.push(...(await openPullsIn(context, repository)));
  const held = heldNow(context);
  return listed.filter((pull) => !isAmong(held, pull));
}

/** The open pull requests of `repository` as the code host of `context` lists them: none when it cannot. */
async function openPullsIn(context: PoolContext, repository: string): Promise<readonly Listed[]> {
  const urls = await context.codeHost.openPullUrlsOf(repository);
  return (urls ?? []).map((url) => ({ repository, url }));
}

/** Say once for the process of `context` that the repositories cannot be named, with `error`, what naming them threw: the reviewer's gate, which names them, does not load the next time either. */
function sayUnlistable(context: PoolContext, error: unknown): void {
  sayOnce(context, UNLISTABLE, `the open pull requests no ticket holds could not be listed: ${messageOf(error).split("\n", 1)[0]}`);
}

/** The address of every pull request a ticket on the queue of `context` holds now, the ones its live runs have just opened included. */
const heldNow = (context: PoolContext): readonly string[] => [...heldPullUrlsOf(context.store.get(), context.settledPulls), ...openedByLiveRuns(context)];

/** Whether `held` names the pull request at `url`, at that address or at the one its `repository` gives it: a run recorded it under that name before the repository was transferred (HEY-108). PURE. */
function isAmong(held: readonly string[], { repository, url }: Listed): boolean {
  const renamed = configuredUrl(repository, url);
  return held.some((each) => isSamePull(each, url) || isSamePull(each, renamed));
}

/** The pull requests the hook recorded for the runs of `context` that hold a workspace, which the watch may not have put on the run yet (A11-358): the worker still pushes to those branches, so the board does not (A11-215). */
const openedByLiveRuns = (context: PoolContext): readonly string[] =>
  context.store.get().entries.filter(hasWorkspace).flatMap((entry) => readOpenedPulls(runPlace(context, entry).dir).map(({ url }) => url));

/**
 * Read `pull`, which no ticket holds, leaving out of its feedback what `self` wrote, and merge its base into it when it needs that and this pass has not done its part at this head. Whether a ticket of `context` holds it is asked again after
 * the reads, which take time: one that came to hold it meanwhile answers it.
 */
async function bringUpToDate(context: PoolContext, pull: Listed, self: string): Promise<void> {
  const need = await readNeed(context, pull.url, self);
  if (need === null || isAmong(heldNow(context), pull) || isHandled(context, pull.url, need.head)) return;
  await mergeBase(context, pull.url, need);
}

/**
 * What the pull request at `url` needs of its base, or null when it needs nothing, cannot be read, or its author is outside the org. The feedback is read first, leaving out what `self` wrote, through the code host of `context`,
 * so one that needs nothing costs no read of its review state.
 */
async function readNeed(context: PoolContext, url: string, self: string): Promise<Need | null> {
  const attempt = await attemptAsync(() => readFeedbackOf(context, url, self));
  const read = attempt.ok ? attempt.value : null;
  if (read === null) return sayUnread(context, url);
  readAnswered(context, `unheld ${url}`);
  const kind = needOf(read);
  if (kind === null || read.head === null) return null;
  return await isOrgOwn(context, url) ? { head: read.head, base: read.base, kind } : null;
}

/** Whether the code host of `context` says the author of the pull request at `url` is inside the org. No when it cannot say. */
async function isOrgOwn(context: PoolContext, url: string): Promise<boolean> {
  const attempt = await attemptAsync(() => context.codeHost.readReviewState(url));
  const state = attempt.ok ? attempt.value : null;
  return state?.trust === "inside";
}

/** Tell the rule of repeated reads on `context` that the feedback on the org's own pull request at `url` could not be read, so it was not checked: one that conflicts must not stay without a line. Nothing is said of an outside author's. */
async function sayUnread(context: PoolContext, url: string): Promise<null> {
  if (await isOrgOwn(context, url)) readMissed(context, { key: `unheld ${url}`, service: "github", words: `${pullLabel(url)} could not be read, so whether it needs its base was not checked; the next watch asks again`, undone: "pull requests no ticket holds are not brought up to date" });
  return null;
}

/** Whether this pass of `context` has done its part for the pull request at `url` at `head`: it said a real conflict, or asked for an update the host has had less than the grace to make. A refusal is asked again. */
function isHandled(context: PoolContext, url: string, head: string): boolean {
  const known = context.baseMerges.get(memoryKey(url));
  if (known?.head !== head) return false;
  if (known.step === "held") return true;
  return (known.step === "merging" || known.step === "behind") && context.now() - (known.at ?? context.now()) < MERGE_GRACE_MS;
}

/** Ask the code host of `context` to merge the base into the pull request at `url`, which is in `need` of it, and say what came of it. */
async function mergeBase(context: PoolContext, url: string, need: Need): Promise<void> {
  const report = reportOf(await askUpdate(context, url, need.head), url, need);
  if (report !== null) remember(context, url, report);
}

/** What `result`, the host's answer to the update of the pull request at `url`, read at `head`, of the branch `base` in the way `kind` says, comes to. Null for `up-to-date`: the read was stale, so nothing is recorded. PURE. */
function reportOf(result: UpdateBranchResult, url: string, { head, base, kind }: Need): Report | null {
  switch (result.kind) {
    case "updated": { return { next: { head, step: kind }, line: baseMergeWords(url, base, kind) }; }
    case "conflict": { return { next: { head, step: "held" }, line: unheldConflictWords(url, base ?? undefined) }; }
    case "refused": { return { next: { head, step: "refused", reason: result.reason }, line: `${pullLabel(url)} could not be brought up to date with ${base ?? "its base"} (${result.reason}); the next watch asks again` }; }
    case "up-to-date": { return null; }
  }
}

/** Remember `next` for the pull request at `url` on `context`, and log `line` when what it says is new: another head, another step, or another reason for a refusal. */
function remember(context: PoolContext, url: string, { next, line }: Report): void {
  const before = context.baseMerges.get(memoryKey(url));
  context.baseMerges.set(memoryKey(url), { ...next, at: context.now() });
  if (before?.head !== next.head || before.step !== next.step || before.reason !== next.reason) log(line);
}
