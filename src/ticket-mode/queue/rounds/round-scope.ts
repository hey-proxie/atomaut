// @ts-check
/**
 * Which pull requests a round is for (HEY-694): those the words it is queued with name. Every source of a round's feedback names its pull request. PURE.
 *
 * @module round-scope
 */
import { parsePull, repositorySlugOf } from "../../board-view/pull-url.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { hasUnansweredRound } from "../../merge-holds/decide.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import type { HeadMove, HeadOfPull, NumberedMention, PullNow, RoundScope } from "./round-scope.types.ts";

/** A `#<number>` in a text, with the word or `owner/repo` written before it, if any. */
const NUMBERED = /(?:([\w.-]+(?:\/[\w.-]+)?) ?)?#(\d+)(?!\d)/g;

/** The queued round `round` with the record {@link roundScopeOf} gives for `from` and `text`, or as it is when there is nothing to record. PURE. */
export function scopedRound(round: Entry, from: Entry, text: string): Entry {
  const roundScope = roundScopeOf(from, text);
  return roundScope === null ? round : { ...round, roundScope };
}

/**
 * What a round for the run `entry`, queued with `text`, holds: the open pull requests `text` names, and it spares the others whose head is known. A text that names none of them spares none, and null says the round holds every one at once with nothing to record. PURE.
 * @param entry the run as it was before the round, with what the last watch read of its pull requests
 * @param text the words the round is queued with
 */
export function roundScopeOf(entry: Entry, text: string): RoundScope | null {
  const urls = openPulls(entry).map(({ url }) => url);
  const named = pullsNamedIn(text, urls);
  const heads = urls.flatMap((url) => {
    const read = entry.pullHeads?.[url];
    return read === undefined ? [] : { url, ...read };
  });
  const spared = named.length === 0 ? [] : heads.filter(({ url }) => !named.includes(url));
  const unapproved = heads.filter((each) => !each.approved && !spared.includes(each));
  return spared.length + unapproved.length === 0 ? null : { spares: byUrl(spared), unapproved: byUrl(unapproved) };
}

/**
 * The pull requests of `pulls` that `text` names: by address, by `owner/repo#n` or `repo#n` (with or without a space), or by a bare `#n`, which names every one of them with that number. PURE.
 * @param text the words to look in
 * @param pulls the addresses of the pull requests it may name
 */
export function pullsNamedIn(text: string, pulls: readonly string[]): readonly string[] {
  const numbered = text.matchAll(NUMBERED).flatMap(([, before, number]) => namedByNumber(pulls, { before, number })).toArray();
  const named = new Set([...pulls.filter((url) => isAddressIn(text, url)), ...numbered]);
  return pulls.filter((url) => named.has(url));
}

const isAddressIn = (text: string, url: string): boolean => text.split(url).slice(1).some((after) => !/^\d/.test(after));

/** The pull requests of `pulls` that `mention` means: its `number` in the repository written `before` it, else, when none of them is in it, every one with that `number`. */
function namedByNumber(pulls: readonly string[], { before, number }: NumberedMention): readonly string[] {
  const repository = before?.toLowerCase();
  const isRepository = (url: string): boolean => repository !== undefined && [repositorySlugOf(url), parsePull(url)?.repo].some((name) => name?.toLowerCase() === repository);
  const isQualified = pulls.some(isRepository);
  return pulls.filter((url) => parsePull(url)?.number === number && (!isQualified || isRepository(url)));
}

const byUrl = (pulls: readonly HeadOfPull[]): Record<string, string> => Object.fromEntries(pulls.map(({ url, head }) => [url, head]));

/**
 * The queued round `entry` once the Decisions lines `added` join it: it no longer spares the pull requests they name, and spares none when they name none. PURE.
 * @param entry the round the lines join
 * @param added the Decisions lines
 */
export function scopeWithDecisions(entry: Entry, added: string): Entry {
  const { roundScope } = entry;
  if (roundScope === undefined) return entry;
  const named = pullsNamedIn(added, openPulls(entry).map(({ url }) => url));
  const spares = named.length === 0 ? {} : without(roundScope.spares, named);
  return { ...entry, roundScope: { ...roundScope, spares } };
}

const without = (heads: Readonly<Record<string, string>>, urls: readonly string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(heads).filter(([url]) => !urls.includes(url)));

/**
 * `queue` once the pull request at `url` is read as `now`: a live round spares it no longer when its head has moved, and no longer waits to hold it once it is approved. A round that ended with no answer is owed the hold of one it spared and then
 * pushed to before a read saw it. `queue` itself when no round's record changes. PURE.
 * @param queue the board's queue
 * @param url the pull request's address
 * @param now what the read says of it
 */
export function scopeAfterRead(queue: Queue, url: string, now: PullNow): Queue {
  const entries = queue.entries.map((entry) => (entry.phase === "finished" ? endedAfterRead(entry, url, now) : entryAfterRead(entry, url, now)));
  return entries.every((entry, at) => entry === queue.entries[at]) ? queue : { ...queue, entries };
}

function entryAfterRead(entry: Entry, url: string, { head, isApproved }: PullNow): Entry {
  const { roundScope } = entry;
  if (roundScope === undefined) return entry;
  const { spares, unapproved } = roundScope;
  const hasMoved = spares[url] !== undefined && spares[url] !== head;
  const isNowApproved = isApproved && unapproved[url] !== undefined;
  if (!hasMoved && !isNowApproved) return entry;
  return { ...entry, roundScope: { spares: hasMoved ? without(spares, [url]) : spares, unapproved: isNowApproved ? without(unapproved, [url]) : unapproved } };
}

/** The run `entry`, over, once `url` is read at `head`: one spared at another head is owed its hold when the round did not answer. */
function endedAfterRead(entry: Entry, url: string, { head }: PullNow): Entry {
  const { roundScope } = entry;
  if (roundScope === undefined || !hasUnansweredRound(entry)) return entry;
  const spared = roundScope.spares[url];
  if (spared === undefined || spared === head) return entry;
  return { ...entry, roundScope: { spares: without(roundScope.spares, [url]), unapproved: { ...roundScope.unapproved, [url]: head } } };
}

/** The record of `spares` and `unapproved` once the board's own push has moved a head from `from` to `to`: that push is not the round's. PURE. */
export function movedScope({ spares, unapproved }: RoundScope, { from, to }: HeadMove): RoundScope {
  const moved = (heads: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(heads).map(([url, head]) => [url, head === from ? to : head]));
  return { spares: moved(spares), unapproved: moved(unapproved) };
}
