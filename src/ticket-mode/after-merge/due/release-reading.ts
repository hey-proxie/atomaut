/**
 * Whether a release holds each merge that open After-merge checks wait on (HEY-469), read through the code host's optional `readReleasesHolding`. A repository is asked at most once every {@link RELEASES_EVERY_MS}, with all its waiting commits at once, and a commit read as held is never asked about again.
 * The reading says nothing, and the hour decides, for a repository with no releases, a read that failed, a commit that could not be compared or was not named, and a host without the operation. A repository that publishes releases holds a merge only once a release does.
 */
import { hasFeatures } from "../../../plugins/has-features.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { isPastGrace, otherRepositoryOf } from "./installed.ts";
import type { Merge } from "./installed.types.ts";
import type { AskedAgain, AskedReleases, DueMerges, Released, ReleaseMemory, ReleaseReads, ReleasesOffered } from "./release-reading.types.ts";

/** A repository's releases, and a pull request's merge commit, are asked for at most this often. */
export const RELEASES_EVERY_MS = 60_000;

/** A memory with nothing read yet. */
export const emptyReleaseMemory = (): ReleaseMemory => ({ asked: new Map(), held: new Set(), commits: new Map(), turn: { last: Promise.resolve() } });

/** Read what is due of `merges` and of `awaited` on `context` and answer for any merge. An `awaited` merge, one a check waits to see released (HEY-469), is asked about until a release holds it, whatever the hour. A call waits for the one before it on the same memory, so a sweep beside another never reads the same twice, nor judges a merge whose read is under way. */
export function releaseReading(context: ReleaseReads, merges: readonly Merge[], awaited: readonly Merge[] = []): Promise<Released> {
  const { turn } = context.memory;
  const read = readAfter(turn.last, context, { merges, awaited });
  turn.last = Promise.allSettled([read]);
  return read;
}

/** {@link readDue} of `due` on `context`, once `before` has settled. */
async function readAfter(before: Promise<unknown>, context: ReleaseReads, due: DueMerges): Promise<Released> {
  await before;
  return readDue(context, due);
}

/** Ask `context` what `merges` and `awaited` still need and answer for any merge. Merges into the tool's own repository, any of `merges` that already counts as installed and any of `awaited` that a release holds are not asked about. */
async function readDue(context: ReleaseReads, { merges, awaited }: DueMerges): Promise<Released> {
  if (!canReadReleases(context)) return () => undefined;
  const unsettled = [...merges.filter((merge) => !isSettled(context, merge)), ...awaited.filter((merge) => verdictOf(context, merge) !== true)];
  const waiting = unsettled.filter((merge) => otherRepositoryOf(merge, context.own) !== null);
  await Promise.all(waiting.map((merge) => readCommit(context, merge)));
  const asks = [...commitsByRepository(context, waiting)];
  await Promise.all(asks.map(([repository, commits]) => askReleases(context, repository, commits)));
  return (merge) => verdictOf(context, merge);
}

/** Whether the code host of `context` can say which commits a release holds. */
const canReadReleases = (context: ReleaseReads): context is ReleasesOffered => hasFeatures(context.codeHost, "readReleasesHolding");

/** The merge commit of the merge at `url`: the run log's `commit`, or the one `memory` holds from the code host. */
const commitOf = ({ memory }: ReleaseReads, { url, commit }: Merge): string | null => commit ?? memory.commits.get(url)?.commit ?? null;

/** What the memory of `context` says of `merge`: a held commit is held; a repository that publishes releases, asked or not yet, does not hold one it has not said it holds; anything else says nothing. */
function verdictOf(context: ReleaseReads, merge: Merge): boolean | undefined {
  const repository = otherRepositoryOf(merge, context.own);
  const commit = commitOf(context, merge);
  if (repository === null || commit === null) return undefined;
  if (context.memory.held.has(`${repository} ${commit}`)) return true;
  const answer = context.memory.asked.get(repository)?.answer;
  return answer?.publishes === true && !answer.unread.includes(commit) ? false : undefined;
}

/** Whether `merge` needs no more reading on `context`: it is held, or it has been asked about, the reading says nothing and the hour has passed. One never asked about is read once, however old. */
function isSettled(context: ReleaseReads, merge: Merge): boolean {
  const verdict = verdictOf(context, merge);
  if (verdict !== undefined) return verdict;
  return wasAsked(context, merge) && isPastGrace(merge, context.now());
}

/** Whether the code host has been asked, through `context`, what `merge` needs: its commit, and then whether a release holds that. */
function wasAsked(context: ReleaseReads, merge: Merge): boolean {
  const commit = commitOf(context, merge);
  if (commit === null) return context.memory.commits.has(merge.url);
  return context.memory.asked.get(otherRepositoryOf(merge, context.own) ?? "")?.commits.includes(commit) === true;
}

/** Ask the code host of `context` for the merge commit of `merge` when the run log has none, unless it was asked less than a minute ago. */
async function readCommit(context: ReleaseReads, merge: Merge): Promise<void> {
  const { codeHost, memory, now } = context;
  if (commitOf(context, merge) !== null || !hasFeatures(codeHost, "readPullMerge") || isRecent(context, memory.commits.get(merge.url)?.at)) return;
  memory.commits.set(merge.url, { at: now(), commit: null });
  const words = `the merge commit of ${merge.url} could not be read for the After-merge checks that wait for its release`;
  const answer = await saidOrMissed(context, { key: `release-merge ${merge.url}`, words, read: () => codeHost.readPullMerge(merge.url) });
  if (answer !== null) memory.commits.set(merge.url, { at: now(), commit: answer.mergeCommit });
}

/** The commits `context` knows of `merges`, by repository. */
function commitsByRepository(context: ReleaseReads, merges: readonly Merge[]): Map<string, Set<string>> {
  const byRepository = new Map<string, Set<string>>();
  for (const merge of merges) addCommit(byRepository, otherRepositoryOf(merge, context.own), commitOf(context, merge));
  return byRepository;
}

/** Add `commit` to those of `repository` in `byRepository`, when both are known. */
function addCommit(byRepository: Map<string, Set<string>>, repository: string | null, commit: string | null): void {
  if (repository !== null && commit !== null) byRepository.set(repository, (byRepository.get(repository) ?? new Set()).add(commit));
}

/** Ask through `context` which of `commits` a release of `repository` holds, unless the repository was asked less than a minute ago. */
async function askReleases(context: ReleasesOffered, repository: string, commits: ReadonlySet<string>): Promise<void> {
  const { codeHost, memory, now } = context;
  const before = memory.asked.get(repository);
  if (isRecent(context, before?.at)) return;
  const asked = [...commits];
  const words = `the releases of ${repository} could not be read for the After-merge checks that wait for one`;
  const answer = await saidOrMissed(context, { key: `releases ${repository}`, words, read: () => codeHost.readReleasesHolding(repository, asked) });
  memory.asked.set(repository, withSilentKept({ at: now(), commits: asked, answer }, before));
  const held = answer?.held ?? [];
  for (const commit of held) memory.held.add(`${repository} ${commit}`);
}

/** `next`, still holding the commits `before` said nothing of (a failed read, or a compare that failed) and `next` did not ask about: one that stopped being asked about must not then read as not held. PURE. */
function withSilentKept(next: AskedReleases, before: AskedReleases | undefined): AskedReleases {
  const kept = silentOf(before).filter((commit) => !next.commits.includes(commit));
  if (kept.length === 0) return next;
  const answer = next.answer === null ? null : { ...next.answer, unread: [...next.answer.unread, ...kept] };
  return { ...next, commits: [...next.commits, ...kept], answer };
}

/** The commits `asked` said nothing of: all of them when the read failed, else those it could not compare. PURE. */
function silentOf(asked: AskedReleases | undefined): readonly string[] {
  if (asked === undefined) return [];
  return asked.answer === null ? asked.commits : asked.answer.unread;
}

const isRecent = ({ now }: ReleaseReads, at: number | undefined): boolean => at !== undefined && now() - at < RELEASES_EVERY_MS;

/** What `asked` (its `read`) answers, or null when it answers that or throws: told to the rule of repeated reads of `context` under its key, in its words. */
async function saidOrMissed<T>(context: ReleaseReads, asked: AskedAgain<T>): Promise<T | null> {
  try {
    return heard(context, asked, await asked.read());
  } catch (error) {
    return missed(context, asked.key, `${asked.words}: ${messageOf(error)}`);
  }
}

/** Tell the rule of repeated reads of `context` how `asked` went by its `answer`, which is returned: null is a failed read. */
function heard<T>(context: ReleaseReads, asked: AskedAgain<T>, answer: T | null): T | null {
  if (answer === null) return missed(context, asked.key, asked.words);
  context.reads.answered(asked.key);
  return answer;
}

/** Tell the rule of repeated `reads` that the read counted under `key` failed, in `words`. */
function missed({ reads }: ReleaseReads, key: string, words: string): null {
  reads.missed({ key, service: "github", words, undone: "After-merge checks that wait for a release there are held to the hour", everyMs: RELEASES_EVERY_MS });
  return null;
}
