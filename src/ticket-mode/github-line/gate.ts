// @ts-check
/**
 * Whether a queued run waits for GitHub (HEY-690), asked before it is asked whether it fits the host, so a held run claims nothing of it.
 *
 * Only a run that would begin work leading to a NEW pull request waits: a first start, a start after planning and the next step of a plan. Rounds on open pull requests, decision rounds, talk and planning runs, the planner's round for a
 * wait cycle and a run that the board stopped after it had begun go on. A Retry of a run with no pull request is a first start again. A run whose repository is not known is not held.
 */
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { Wait } from "../host-pressure/pool-fit.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Entry, isLive } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { isCyclePlanner } from "../queue/waits/queue-cycle.ts";
import { reposOfEntry } from "../repo-holds/holds.ts";
import { currentSlug } from "../repo-moves/moves.ts";
import { startKindOf } from "../start-order/order.ts";
import type { StartKind } from "../start-order/order.types.ts";
import { kindOf } from "../ticket-picking/suggest-model.ts";
import type { GithubGate, Judging, RepositoryWait } from "./gate.types.ts";
import type { WaitWords } from "./line.types.ts";
import { heldLine } from "./live.ts";
import { holdWait, limitWait } from "./words.ts";

const NEW_WORK: ReadonlySet<StartKind> = new Set(["first", "planned", "step"]);

/**
 * The GitHub gate of one pass over the queue of `context`: `waitOf` says why a run waits, and `passes` is told of each run the pass does start, which counts towards its repository's limit.
 */
export function githubGate(context: PoolContext): GithubGate {
  const { line, settings } = heldLine(context);
  const passed = new Set<Entry>();
  const judging = line === undefined || settings === undefined ? null : { context, line, settings, passed };
  return {
    waitOf: (entry) => (judging === null || !isNewWork(entry) ? null : waitFor(entry, judging)),
    passes: (entry) => { if (isNewWork(entry)) passed.add(entry); },
  };
}

/** Whether `entry` would begin work that leads to a new pull request. PURE. */
function isNewWork(entry: Entry): boolean {
  const opensNone = entry.plan !== undefined || isCyclePlanner(entry) || openPulls(entry).length > 0;
  return NEW_WORK.has(startKindOf(entry)) && !opensNone && !wasStopped(entry);
}

/** Whether the board stopped the run of `entry` after it had begun. PURE. */
const wasStopped = (entry: Entry): boolean => [entry.stoppedForBlocker, entry.stoppedForUpdate, entry.stoppedForLogin].some((stopped) => stopped !== undefined);

/** Why the new work of `entry` waits, by what `judging` knows: its organisation's line, else a repository's limit. Marked as giving way, so nothing reports it as the host's own pressure. */
function waitFor(entry: Entry, judging: Judging): Wait | null {
  const repositories = repositoriesOf(entry, judging);
  const found = firstOf(repositories, (repository) => lineWait(repository, judging)) ?? firstOf(repositories, (repository) => openPullWait(repository, judging));
  return found === null ? null : { ...found, givesWay: true };
}

function firstOf(repositories: readonly string[], waitOf: RepositoryWait): WaitWords | null {
  for (const repository of repositories) {
    const wait = waitOf(repository);
    if (wait !== null) return wait;
  }
  return null;
}

/** The current lower-cased `owner/name` of each repository the run of `entry` is known to work in, by what `judging` knows of the clones (its `context` and `line`). A batch is one run, of all its members' repositories. */
function repositoriesOf(entry: Entry, { context, line }: Judging): string[] {
  const queue = context.store.get();
  const members = [entry, ...queue.entries.filter((each) => runOf(each) === runOf(entry) && each !== entry)];
  const named = members.flatMap((member) => namedBy(member, context));
  const slugs = named.flatMap((repository) => (repository.includes("/") ? repository : (line.repositories[repository] ?? [])));
  return [...new Set(slugs.map((slug) => currentSlug(queue.repoMoves, slug).toLowerCase()))];
}

/** The repositories `entry` was placed in, else the one its ticket names among the clones of `context`. */
function namedBy(entry: Entry, context: PoolContext): readonly string[] {
  const placed = reposOfEntry(entry);
  if (placed.length > 0) return placed;
  const { repo } = kindOf(entry.ticket, Object.keys(context.settings.clones));
  return repo === null ? [] : [repo];
}

const ownerOf = (repository: string): string => repository.split("/", 1)[0];

function lineWait(repository: string, { line, settings }: Judging): WaitWords | null {
  const organisation = ownerOf(repository);
  const read = line.organisations[organisation];
  if (settings.minutes === 0 || read?.isHolding !== true || read.figures === undefined) return null;
  return holdWait(organisation, read.figures, settings.minutes);
}

function openPullWait(repository: string, judging: Judging): WaitWords | null {
  const limit = judging.settings.limits[repository];
  const read = judging.line.organisations[ownerOf(repository)]?.openPulls;
  if (limit === undefined || read === undefined) return null;
  const listed = read[repository] ?? { count: 0, urls: [] };
  const open = listed.count + unlistedPulls(repository, listed.urls, judging) + comingRuns(repository, judging);
  return open >= limit ? limitWait(repository, open, limit) : null;
}

/** How many open pull requests of `repository` the board of `judging` (its `context`) holds that the reading's `urls` do not list: ones opened since. */
function unlistedPulls(repository: string, urls: readonly string[], { context }: Judging): number {
  const listed = new Set(urls.map((url) => url.toLowerCase()));
  const held = context.store.get().entries.flatMap((entry) => openPulls(entry).map(({ url }) => url.toLowerCase()));
  return new Set(held.filter((url) => url.startsWith(`https://github.com/${repository}/pull/`) && !listed.has(url))).size;
}

/** How many runs of this board, live or started by the pass of `judging`, will open a pull request in `repository` and have opened none. */
function comingRuns(repository: string, judging: Judging): number {
  const live = judging.context.store.get().entries.filter(isLive);
  const unopened = [...live, ...judging.passed].filter((entry) =>
    entry.plan === undefined && entry.talk !== true && openPulls(entry).length === 0 && repositoriesOf(entry, judging).includes(repository));
  return new Set(unopened.map(runOf)).size;
}
