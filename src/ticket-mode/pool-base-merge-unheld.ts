// @ts-check
/**
 * Bringing up to date the open pull requests of the org's own that no ticket on the queue holds (HEY-31), the second pass of `watchKeptPulls`.
 *
 * THE REVIEWER'S SWEEP READS EVERY OPEN PULL REQUEST, WHATEVER RUN IT HAS (A11-119), AND THE BASE-MERGE SWEEP READ ONLY A TICKET'S, so a pull request no ticket held was reviewed and never brought up to date: a11ign/auth-capture-check#1 sat
 * `CONFLICTING` for a month with no line in the board's log. This pass asks the code host to merge the base in, as `mergeBaseInto` does, for a pull request inside the org's trust line. There is no run to put a round, a card or a run-log event
 * on: a real conflict is said in the board's log, once for each head, and a person decides what becomes of it.
 */
import type { UpdateBranchResult } from "../plugins/contracts/code-host.ts";
import { askUpdate } from "./pool-checks.ts";
import type { BaseMerge } from "./pool-outcome.ts";
import { holdsWorkspace, MERGE_GRACE_MS, needOf } from "./pool-base-merge.ts";
import { baseMergeWords, unheldConflictWords } from "./board-view/base-merge-words.ts";
import { pullLabel } from "./board-view/pull-label.ts";
import { samePull } from "./board-view/pull-url.ts";
import { heldPullUrlsOf } from "./kept-pulls.ts";
import { readOpenedPulls } from "./opened-record.ts";
import { log, messageOf, runPlace } from "./pool-state.ts";
import { attemptAsync } from "../lib/attempt.ts";
import type { PoolContext } from "./pool-context.ts";
import { readFeedbackOf } from "./read-feedback.ts";
import { configuredUrl, reviewedRepositories, type WatchedRepositories } from "./ticketless-pulls/sweep.ts";

/** An open pull request, and the repository it was listed under. */
type Listed = Readonly<{ repository: string; url: string }>;

/** What an open pull request needs of its base: the head it was read at, the branch it merges into, and whether it conflicts or only lags. */
type Need = Readonly<{ head: string; base: string | null; kind: "merging" | "behind" }>;

/** What there is to report of an update the host was asked for: the record to keep of it, and the line that says it. */
type Report = Readonly<{ next: BaseMerge; line: string }>;

/** The key under which the pool remembers, among the lines it says once, that it said it cannot list. */
const UNLISTABLE = "unheld-unlistable";

/** What `ctx.baseMerges` holds this pass's memory of `url` under. Not the bare address: a ticket that comes to hold the pull request decides it afresh, and a `held` record of this pass there would read as that ticket's round already decided. */
const memoryKey = (url: string): string => `unheld ${url}`;

/**
 * Bring up to date each open pull request of `repositoriesOf`'s repositories that no ticket on `ctx`'s queue holds, whose author is inside the org, and that conflicts with its base or is behind it. Does nothing where the code host
 * cannot update a branch, or the repositories cannot be named. A failure is said as this pass's own, not as one of the tickets' sweep it follows. Never rejects.
 */
export async function sweepUnheldPulls(ctx: PoolContext, repositoriesOf: WatchedRepositories = reviewedRepositories): Promise<void> {
  if (ctx.codeHost.updateBranch === undefined) return;
  const swept = await attemptAsync(() => bringEachUpToDate(ctx, repositoriesOf));
  if (!swept.ok) log(`the pull requests no ticket holds could not all be looked at: ${messageOf(swept.error).split("\n")[0]}`);
}

/** The pass itself, over `ctx` and `repositoriesOf`'s repositories: one pull request after another. */
async function bringEachUpToDate(ctx: PoolContext, repositoriesOf: WatchedRepositories): Promise<void> {
  const pulls = await unheldPullsOf(ctx, repositoriesOf);
  if (pulls.length === 0) return;
  const self = ctx.ownLogin.value ?? await ctx.ownLogin.readOnce(ctx.codeHost);
  if (self === null) return log("the GitHub account the workers use could not be read, so no pull request that no ticket holds was looked at");
  for (const pull of pulls) await bringUpToDate(ctx, pull, self);
}

/** The open pull requests of `repositoriesOf`'s repositories that no ticket of `ctx` holds. A repository whose list cannot be read is left for the next sweep. */
async function unheldPullsOf(ctx: PoolContext, repositoriesOf: WatchedRepositories): Promise<readonly Listed[]> {
  const named = await attemptAsync(() => repositoriesOf(ctx));
  if (!named.ok) {
    sayUnlistable(ctx, named.error);
    return [];
  }
  const listed: Listed[] = [];
  for (const repository of named.value) listed.push(...await openPullsIn(ctx, repository));
  const held = heldNow(ctx);
  return listed.filter((pull) => !isAmong(held, pull));
}

/** The open pull requests of `repository` as the code host of `ctx` lists them: none when it cannot. */
async function openPullsIn(ctx: PoolContext, repository: string): Promise<readonly Listed[]> {
  const urls = await ctx.codeHost.openPullUrlsOf(repository);
  return (urls ?? []).map((url) => ({ repository, url }));
}

/** Say once for the process of `ctx` that the repositories cannot be named, with `error`, what naming them threw: the reviewer's gate, which names them, does not load the next time either. */
function sayUnlistable(ctx: PoolContext, error: unknown): void {
  sayOnce(ctx, UNLISTABLE, `the open pull requests no ticket holds could not be listed: ${messageOf(error).split("\n")[0]}`);
}

/** The address of every pull request a ticket on the queue of `ctx` holds now, the ones its live runs have just opened included. */
const heldNow = (ctx: PoolContext): readonly string[] => [...heldPullUrlsOf(ctx.store.get(), ctx.settledPulls), ...openedByLiveRuns(ctx)];

/** Whether `held` names the pull request at `url`, at that address or at the one its `repository` gives it: a run recorded it under that name before the repository was transferred (HEY-108). PURE. */
function isAmong(held: readonly string[], { repository, url }: Listed): boolean {
  const renamed = configuredUrl(repository, url);
  return held.some((each) => samePull(each, url) || samePull(each, renamed));
}

/** The pull requests the hook recorded for the runs of `ctx` that hold a workspace, which the watch may not have put on the run yet (A11-358): the worker still pushes to those branches, so the board does not (A11-215). */
const openedByLiveRuns = (ctx: PoolContext): readonly string[] =>
  ctx.store.get().entries.filter(holdsWorkspace).flatMap((entry) => readOpenedPulls(runPlace(ctx, entry).dir).map(({ url }) => url));

/**
 * Read `pull`, which no ticket holds, leaving out of its feedback what `self` wrote, and merge its base into it when it needs that and this pass has not done its part at this head. Whether a ticket of `ctx` holds it is asked again after
 * the reads, which take time: one that came to hold it meanwhile answers it.
 */
async function bringUpToDate(ctx: PoolContext, pull: Listed, self: string): Promise<void> {
  const need = await readNeed(ctx, pull.url, self);
  if (need === null || isAmong(heldNow(ctx), pull) || isHandled(ctx, pull.url, need.head)) return;
  await mergeBase(ctx, pull.url, need);
}

/**
 * What the pull request at `url` needs of its base, or null when it needs nothing, cannot be read, or its author is outside the org. The feedback is read first, leaving out what `self` wrote, through the code host of `ctx`,
 * so one that needs nothing costs no read of its review state.
 */
async function readNeed(ctx: PoolContext, url: string, self: string): Promise<Need | null> {
  const read = await readFeedbackOf(ctx, url, self).catch(() => null);
  if (read === null) return sayUnread(ctx, url);
  const kind = needOf(read);
  if (kind === null || read.head === null) return null;
  return await isOrgOwn(ctx, url) ? { head: read.head, base: read.base, kind } : null;
}

/** Whether the code host of `ctx` says the author of the pull request at `url` is inside the org. No when it cannot say. */
async function isOrgOwn(ctx: PoolContext, url: string): Promise<boolean> {
  const state = await ctx.codeHost.readReviewState(url).catch(() => null);
  return state?.trust === "inside";
}

/** Say once for the process of `ctx` that the feedback on the org's own pull request at `url` could not be read, so it was not checked: one that conflicts must not stay without a line. Nothing is said of an outside author's. */
async function sayUnread(ctx: PoolContext, url: string): Promise<null> {
  if (await isOrgOwn(ctx, url)) sayOnce(ctx, `unheld-unread ${url}`, `${pullLabel(url)} could not be read, so whether it needs its base was not checked; the next watch asks again`);
  return null;
}

/** Log `line` once for the process of `ctx` under `key`: the sweep looks at the same pull request every time. */
function sayOnce(ctx: PoolContext, key: string, line: string): void {
  if (!ctx.refusedHeads.has(key)) log(line);
  ctx.refusedHeads.add(key);
}

/** Whether this pass of `ctx` has done its part for the pull request at `url` at `head`: it said a real conflict, or asked for an update the host has had less than the grace to make. A refusal is asked again. */
function isHandled(ctx: PoolContext, url: string, head: string): boolean {
  const known = ctx.baseMerges.get(memoryKey(url));
  if (known?.head !== head) return false;
  if (known.step === "held") return true;
  return (known.step === "merging" || known.step === "behind") && ctx.now() - (known.at ?? ctx.now()) < MERGE_GRACE_MS;
}

/** Ask the code host of `ctx` to merge the base into the pull request at `url`, which is in `need` of it, and say what came of it. */
async function mergeBase(ctx: PoolContext, url: string, need: Need): Promise<void> {
  const report = reportOf(await askUpdate(ctx, url, need.head), url, need);
  if (report !== null) remember(ctx, url, report);
}

/** What `result`, the host's answer to the update of the pull request at `url`, read at `head`, of the branch `base` in the way `kind` says, comes to. Null for `up-to-date`: the read was stale, so nothing is recorded. PURE. */
function reportOf(result: UpdateBranchResult, url: string, { head, base, kind }: Need): Report | null {
  switch (result.kind) {
    case "updated": return { next: { head, step: kind }, line: baseMergeWords(url, base, kind) };
    case "conflict": return { next: { head, step: "held" }, line: unheldConflictWords(url, base) };
    case "refused": return { next: { head, step: "refused", reason: result.reason }, line: `${pullLabel(url)} could not be brought up to date with ${base ?? "its base"} (${result.reason}); the next watch asks again` };
    case "up-to-date": return null;
  }
}

/** Remember `next` for the pull request at `url` on `ctx`, and log `line` when what it says is new: another head, another step, or another reason for a refusal. */
function remember(ctx: PoolContext, url: string, { next, line }: Report): void {
  const before = ctx.baseMerges.get(memoryKey(url));
  ctx.baseMerges.set(memoryKey(url), { ...next, at: ctx.now() });
  if (before?.head !== next.head || before.step !== next.step || before.reason !== next.reason) log(line);
}
