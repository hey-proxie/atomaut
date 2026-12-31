// @ts-check
/**
 * Whether an open ticket already says what a worker found, in other words (HEY-265). `covering.ts` counts a ticket only when it contains the finding's whole title; this adds the rule that groups held findings (`held.ts`), at a
 * stricter threshold, since a wrong match here joins a finding to a ticket somebody wrote and not to another finding; and a ticket at the same place (`held/place.ts`, HEY-628), however it is worded. Either match therefore keeps the
 * finding's text: it is written on the ticket as a comment ({@link commentFoundOnce}), so a wrong match costs a misplaced comment and not a lost defect.
 */
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import type { Text } from "../descent/subject.types.ts";
import { doesJoin, tokensOf, weightsOf } from "../held/held.ts";
import type { Likeness } from "../held/held.types.ts";
import { isSamePlace, placeOf } from "../held/place.ts";
import { coveredBy } from "./covering.ts";
import type { Covering, SayLine, Tracker } from "./covering.types.ts";
import type { Commenting, Compared, Found } from "./same-defect.types.ts";

/** What an open ticket's title and a finding's must have in common. No title of the 51 a host held on 2026-12-17 covers another, but within the one known group (`same-defect.test.ts`): raise it if one ever does, never lower it. */
export const TICKET_LIKENESS: Likeness = { sharedTokens: 4, similarity: 0.6 };

/** How many of a finding's names are searched for when its title finds no ticket, so that the tracker's calls stay few. */
const NAMES_SEARCHED = 3;

/**
 * What the tracker says of the finding `compared`: a ticket that contains its title, an open one that says it in other words (`alike`: a like title, or the same place), none, or (said through `say`) that it could not be asked.
 * @param tracker the tracker, which can search, and the pass's time
 * @param say where a line is said
 * @param compared the finding
 */
export function coveringOf(tracker: Tracker, say: SayLine, compared: Compared): Promise<Covering> {
  const atPlace = (open: readonly Ticket[]): Promise<string | null> => ticketAtPlace(tracker.source, compared, open);
  const words = compared.place?.names.slice(0, NAMES_SEARCHED) ?? [];
  return coveredBy(tracker, say, { text: compared.title, alike: (open) => alikeTicket(compared, open) ?? atPlace(open), again: { words, alike: atPlace } });
}

/**
 * The key of the first of `open` whose title is like the finding's, or null. PURE.
 * @param compared the finding
 * @param open the open tickets a search of its title found, best first
 */
export function alikeTicket(compared: Compared, open: readonly Pick<Ticket, "key" | "title">[]): string | null {
  const others = open.filter(({ key }) => !compared.runKeys.includes(key));
  const found = tokensOf(compared.title);
  const weights = weightsOf([...new Set([compared.title, ...compared.heldTitles, ...others.map(({ title }) => title)])].map(tokensOf));
  return others.find(({ title }) => doesJoin([found, tokensOf(title)], weights, TICKET_LIKENESS))?.key ?? null;
}

/** Whether `text` says that a worker of one of the `runKeys` of the finding found it: that worker wrote them as two findings, so they are two (HEY-265). */
const isFoundBy = (text: string, { runKeys }: Compared): boolean => runKeys.some((runKey) => text.includes(`by ${runKey}'s worker`));

/**
 * The key of the first of `open` at the finding's place that holds no other finding of its finder, or null. THROWS when a ticket's comments cannot be read.
 * @param source the tracker, whose comments hold the findings joined to a ticket
 * @param compared the finding
 * @param open the open tickets a search found, best first
 */
async function ticketAtPlace(source: Partial<Commenting>, compared: Compared, open: readonly Ticket[]): Promise<string | null> {
  if (compared.place === undefined) return null;
  for (const ticket of open) {
    const isCandidate = !compared.runKeys.includes(ticket.key) && !isFoundBy(ticket.description, compared) && isSamePlace(compared.place, placeOf(ticket));
    if (isCandidate && !(await isJoinedByFinder(source, ticket.key, compared))) return ticket.key;
  }
  return null;
}

/**
 * Whether a comment on the ticket `key` keeps another finding of this finder. The comment of this very finding does not count: one posted though the tracker answered with a failure must still cover it.
 * @param source the tracker
 * @param key the ticket
 * @param compared the finding
 */
async function isJoinedByFinder(source: Partial<Commenting>, key: string, compared: Compared): Promise<boolean> {
  const read = await source.readComments?.(key);
  return read?.comments.some(({ body }) => !isCommentOf(body, compared.title) && isFoundBy(body, compared)) ?? false;
}

/** Whether `body` is the comment that keeps the finding titled `title`: its heading is that title whole, however the tracker escaped or re-bolded it. PURE. */
const isCommentOf = (body: string, title: string): boolean => headingOf(body.trimStart().split("\n", 1)[0]) === headingOf(title);

const headingOf = (line: string): string => line.replaceAll(/\*\*|\\/g, "").trim();

/**
 * The comment that keeps the text of a finding the board joined to a ticket that says it in other words. PURE.
 * @param filing the finding as it would have been filed: its title, and its description, which names who found it
 */
export const foundTooComment = (filing: Text): string =>
  `**${filing.title}**\n\n${filing.description.trimEnd()}\n\nThe board joined this finding to this ticket because their titles are alike or both name the same place, and filed no ticket for it. If it is another defect, file it by hand.\n`;

/**
 * Write the finding on the ticket `key` as a comment, unless one there already names it and its finder: one that was posted though the tracker answered with a failure. A tracker that lists no comments has none.
 * THROWS when the comments cannot be read or the comment cannot be posted.
 * @param source the tracker, which takes comments
 * @param key the ticket
 * @param found the finding as it would have been filed, and who found it
 */
export async function commentFoundOnce(source: Commenting, key: string, found: Found): Promise<void> {
  const read = await source.readComments?.(key);
  const isSaid = read?.comments.some(({ body }) => isCommentOf(body, found.title) && body.includes(found.who)) ?? false;
  if (isSaid) return;
  if (!hasFeatures(source, "comment")) throw new Error("this tracker takes no comments");
  await source.comment(key, foundTooComment(found));
}
