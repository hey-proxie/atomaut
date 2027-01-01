// @ts-check
/** module: what a repeat of a tracker write that may have landed finds on the tracker (HEY-272), so a comment or a ticket is not made twice */
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { repeatedSince, retryLater } from "../accepted-writes/scope.ts";
import { wordsOf } from "../decisions/answer-decision.ts";
import type { Answer } from "./index.types.ts";
import type { RepeatedComment, RepeatedFiling, TicketFiling } from "./tracker-write-route.types.ts";

/** How far the tracker's clock may be behind the board's when a comment or ticket is dated against it. */
const CLOCK_SLACK_MS = 10_000;

/** Whether `made`, a tracker's ISO time, is at or after `since`, allowing for its clock. PURE. */
const isSince = (made: string | undefined, since: number): boolean => made !== undefined && Date.parse(made) >= since - CLOCK_SLACK_MS;

/**
 * For a repeat of a write that may have landed (HEY-272): the answer when `key` already has the comment `body` made since it was first asked for, or when `source` cannot say, and then the repeat is tried later.
 * Null when the comment is to be posted.
 */
export async function earlierComment(source: TicketSource, key: string, body: string): Promise<Answer | null> {
  const since = repeatedSince();
  if (since === null) return null;
  const unknown: Answer = [502, { error: `could not tell whether the comment was posted on ${key}, so it was not posted again: read the ticket` }];
  return hasFeatures(source, "readComments") ? postedSince(source, key, { body, since, unknown }) : unknown;
}

/** {@link earlierComment}'s read of `key`'s comments from `source`: the `unknown` answer `asked` holds when they cannot be read, to be tried later. */
async function postedSince(source: Offering<TicketSource, "readComments">, key: string, asked: RepeatedComment): Promise<Answer | null> {
  try {
    const { comments } = await source.readComments(key);
    return comments.some((each) => isSince(each.createdAt, asked.since) && wordsOf(each.body) === wordsOf(asked.body)) ? [200, { key }] : null;
  } catch {
    retryLater();
    return asked.unknown;
  }
}

/**
 * For a repeat of a filing that may have landed (HEY-272): the answer for the ticket with the same title and description as `filing` (or, when it says `sameAs`, that start and that text), created since it was first asked for, closed ones included, or for a
 * `source` that cannot be searched, which files nothing. Null when the ticket is to be filed.
 */
export async function earlierTicket(source: TicketSource, filing: TicketFiling): Promise<Answer | null> {
  const since = repeatedSince();
  if (since === null) return null;
  const unsearched: Answer = [502, { error: `the tracker could not be searched for "${filing.title}", so it was not filed again: look for the ticket` }];
  return hasFeatures(source, "search") ? filedSince(source, filing, { since, unsearched }) : unsearched;
}

/** {@link earlierTicket}'s search of `source` for `filing`: the `unsearched` answer `asked` holds when the search fails, to be tried later. */
async function filedSince(source: Offering<TicketSource, "search">, filing: TicketFiling, asked: RepeatedFiling): Promise<Answer | null> {
  try {
    return answerFrom(await source.search(filing.title, { closed: true }), filing, asked);
  } catch {
    retryLater();
    return asked.unsearched;
  }
}

/** What the `tickets` a search found say of `filing`: its own ticket, the `unsearched` answer `asked` holds when one alike is not dated, else null, and it is to be filed. PURE. */
function answerFrom(tickets: readonly Ticket[], filing: TicketFiling, asked: RepeatedFiling): Answer | null {
  const { start, holds } = filing.sameAs ?? { start: filing.description, holds: "" };
  const alike = tickets.filter((each) => each.title === filing.title && wordsOf(each.description).startsWith(wordsOf(start)) && wordsOf(each.description).includes(wordsOf(holds)));
  const found = alike.find((each) => isSince(each.createdAt, asked.since));
  if (found !== undefined) return [200, { key: found.key, url: found.url, team: found.team, label: "", title: found.title }];
  return alike.some((each) => each.createdAt === undefined) ? asked.unsearched : null;
}
