// @ts-check
/**
 * module: how long the start of a pull request's reviewer has been refused (HEY-706). A refused start was said once in the log and nowhere else, so a pull request read "review: none yet" for as long as it lasted. From
 * {@link CARD_AFTER_MS} the refusal's words are on the card; one the board knows is lasting asks a person at the same time, any other at {@link ASK_AFTER_MS}, and a spent usage limit never does, since its words say when reviews
 * start again. The clock is kept in memory for each pool: a restart delays the card and loses nothing.
 */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { LookedRefusal, RefusedHead, Standing, StandingRefusal } from "./standing-refusal.types.ts";

const CARD_AFTER_MS = 10 * 60_000;
const ASK_AFTER_MS = 60 * 60_000;

/** The refusals of a Codex config that cannot be used (`codex-trust.ts` of the reviewer plugin), which no later try mends. */
const CODEX_CONFIG_UNUSABLE = /config\.toml (?:could not be (?:read|written)|does not parse as TOML|defines `projects`|would )/;

/** A refusal of an engine whose usage limit is spent (`engine-choice.ts` of the reviewer plugin). */
const SPENT_LIMIT = /limit is spent until \d{4}-\d{2}-\d{2} \d{2}:\d{2}Z/;

/** The words the port starts a refusal with, which name the pull request the card already names. */
const NAMED_PULL = /^no reviewer for \S+: /;

const clocks = new WeakMap<PoolContext, Map<string, Standing>>();

const clockOf = (context: PoolContext): Map<string, Standing> => {
  const held = clocks.get(context) ?? new Map<string, Standing>();
  clocks.set(context, held);
  return held;
};

/**
 * Notes what a look at the reviewer of `url` at `head` came to: a refusal keeps the time the head was first refused. With none, the clock ends only when `isOver` or the head has moved: a look that tried no start, as one between two
 * retries or while checks run again, says nothing of the refusal.
 * @param context the pool
 * @param on the pull request and its head
 * @param on.url the pull request's address
 * @param on.head the head the start was for
 * @param found what the look found
 * @param found.refusal what the start was refused with, or null
 * @param found.isOver whether a start went ahead, a reviewer is live, or the head has its verdict
 */
export function noteRefusal(context: PoolContext, { url, head }: RefusedHead, { refusal, isOver }: LookedRefusal): void {
  const clock = clockOf(context);
  const held = clock.get(url);
  const standing = held?.head === head ? held : undefined;
  if (refusal !== null) clock.set(url, { ...standing, head, since: standing?.since ?? context.now(), words: refusal.replace(NAMED_PULL, "") });
  else if (isOver || standing === undefined) clock.delete(url);
}

/**
 * The words of the refusal of `url`'s reviewer a person is to be asked about, or null. They stay the ones first asked with, so a refusal worded anew at each try asks once.
 * @param context the pool
 * @param url the pull request's address
 */
export function askingRefusalOf(context: PoolContext, url: string): string | null {
  const held = standingRefusalOf(context, url);
  if (held === null || SPENT_LIMIT.test(held.words)) return null;
  const standing = clockOf(context).get(url) as Standing;
  if (!isLasting(context, url, held.words) && context.now() - held.since < ASK_AFTER_MS) return null;
  standing.asked ??= held.words;
  return standing.asked;
}

/**
 * The refusal of `url`'s reviewer that the board says, or null while there is none or it is younger than 10 minutes.
 * @param context the pool
 * @param url the pull request's address
 */
export function standingRefusalOf(context: PoolContext, url: string): StandingRefusal | null {
  const held = clockOf(context).get(url);
  return held === undefined || context.now() - held.since < CARD_AFTER_MS ? null : { since: held.since, words: held.words };
}

/** Whether no later try can help `url`, refused with `words` in the pool `context`: the reviewer has no seat for it (contract 2.7), or Codex's config cannot be used. */
const isLasting = (context: PoolContext, url: string, words: string): boolean => context.reviewer?.seatLabelOf?.(url) === null || CODEX_CONFIG_UNUSABLE.test(words);

/** The pull requests of the pool `context` whose reviewer's start is refused. */
export const refusedPulls = (context: PoolContext): string[] => clockOf(context).keys().toArray();

/**
 * Ends the clocks of the pull requests no longer on the list `listed`, and answers which they were.
 * @param context the pool
 * @param listed the open pull requests
 */
export function forgetStandingRefusals(context: PoolContext, listed: ReadonlySet<string>): string[] {
  const gone = refusedPulls(context).filter((url) => !listed.has(url));
  for (const url of gone) clockOf(context).delete(url);
  return gone;
}
