/**
 * What a `stack-merge` window made of the stacked pull requests a code host said were settled since it began (HEY-23). A LEAF: it imports only the contract's type, so `observe.ts` can read a window through it.
 *
 * The first stacked pull request that a bot settled passes the window, quoted with the repository, the number, what the bot did, who it was and when. A stacked pull request a person settled does not: it is named for the handoff to an
 * agent, `#2002 queued by <login> at <time>`, so a verifier can fail the check citing it.
 */
import type { StackSettle } from "../../plugins/contracts/code-host.types.ts";

/** The most stacked pull requests a person settled that a handoff names: the rest are counted. */
const HANDOFF_NAMES = 5;

/** How a settle is said: what the account did to the pull request. */
const SETTLE_WORDS: Readonly<Record<StackSettle["how"], string>> = { queued: "queued", "auto-merge": "set to auto-merge", merged: "merged" };

/** What a window read: `passed` is the evidence of the bot's settle that passes it, `people` what the handoff adds about the settles of people (empty when there were none). */
export type StackReading = Readonly<{ passed: string } | { people: string }>;

/** A repository a `stack-merge` check watches, and the earliest time a watch of it began. */
export type StackWatch = Readonly<{ repository: string; since: number }>;

/**
 * A date as the evidence says it: the day and the minute, in UTC.
 *
 * @param at the time, in epoch milliseconds
 */
const stamp = (at: number): string => new Date(at).toISOString().slice(0, 16).replace("T", " ");

/**
 * A settle as the handoff quotes it, without the repository: `#2002 queued by DanBeckDev at 2026-11-02 12:10`.
 *
 * @param settle the settle to quote
 */
const settleWords = (settle: StackSettle): string => `#${settle.number} ${SETTLE_WORDS[settle.how]} by ${settle.actor} at ${stamp(settle.at)}`;

/**
 * What the settles of `repository` show a window that began at `began`: the first settle by a bot at or after it passes the window; the settles by people, earliest first, are what a handoff names. A settle from before `began` is no sighting.
 *
 * @param settles the stacked pull requests the code host said were settled
 * @param repository the repository they are of, `owner/name`
 * @param began when the window began, in epoch milliseconds
 */
export function stackReading(settles: readonly StackSettle[], repository: string, began: number): StackReading {
  const inWindow = settles.filter((settle) => settle.at >= began).sort((a, b) => a.at - b.at);
  const bot = inWindow.find((settle) => settle.bot);
  if (bot === undefined) return { people: peopleWords(repository, inWindow) };
  return { passed: `${repository}#${bot.number} ${SETTLE_WORDS[bot.how]} by ${bot.actor} (a bot) at ${stamp(bot.at)}` };
}

/**
 * What a handoff says of the stacked pull requests people settled, led by `; `, or nothing when none was.
 *
 * @param repository the repository, `owner/name`
 * @param settles the settles in the window, by anyone
 */
function peopleWords(repository: string, settles: readonly StackSettle[]): string {
  const words = settles.filter((settle) => !settle.bot).map(settleWords);
  if (words.length === 0) return "";
  const more = words.length > HANDOFF_NAMES ? `; and ${words.length - HANDOFF_NAMES} more` : "";
  return `; stacked pull requests of ${repository} a person settled in the window: ${words.slice(0, HANDOFF_NAMES).join("; ")}${more}`;
}

/**
 * The repositories of `watches`, once each, with the earliest `since` any of its watches has.
 *
 * @param watches one entry for each open check that watches a repository
 */
export function earliestByRepository(watches: readonly StackWatch[]): StackWatch[] {
  const earliest = new Map<string, number>();
  for (const { repository, since } of watches) earliest.set(repository, Math.min(since, earliest.get(repository) ?? since));
  return [...earliest].map(([repository, since]) => ({ repository, since }));
}
