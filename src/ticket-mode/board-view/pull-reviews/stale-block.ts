// @ts-check
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { pullLabel } from "../pull-label.ts";
import { isWatched } from "../pull-status-and-notes/pull-watch.ts";
import { openPulls, type PullHead, type ViewEntry } from "../view-types-and-filters.ts";
import { isParked } from "../waits/crashed-blockers.ts";
import type { StaleBlock, StandoffLook, ViewStandoff } from "./stale-block.types.ts";


/**
 * How long a pull request may sit blocked with no new push and no run before the board flags it. A pull request blocked by a review with no new push and no run is nobody's work: a worker that answers a requested change pushes a fix or hands the run to a person, so this long without either is idle.
 */
export const STALE_BLOCK_MINUTES = 30;

/** How a stale-block note reads once written: the board recognises its own `handedBack` by this form, as it does a conflict's, and clears no other. */
export const STALE_BLOCK_LINE = /has sat changes requested at `[^`]*` for more than \d+ minutes, with no new push and no run: /;

/** Whether `text` is a stale-block note the board wrote. PURE. */
export const isStaleBlockNote = (text: string | undefined): boolean => text !== undefined && STALE_BLOCK_LINE.test(text);

/**
 * The heads of one run's pull requests as the watch read them now, each blocked one stamped with when the board first saw it blocked at that head: kept from `before` while the head and the block stay, else `now`. PURE.
 * @param heads the heads of one run's pull requests, as the watch read them now
 * @param before the heads the board stamped on the previous watch, or undefined when there were none
 * @param now the time of this watch
 */
export function stampedBlocks(heads: Readonly<Record<string, PullHead>>, before: Readonly<Record<string, PullHead>> | undefined, now: number): Readonly<Record<string, PullHead>> {
  return Object.fromEntries(Object.entries(heads).map(([url, head]) => {
    const unstamped = withoutKeys(head, "blockedSince");
    if (head.review !== "changes-requested") return [url, unstamped];
    const earlier = before?.[url];
    const kept = earlier?.head === head.head && earlier.review === "changes-requested" ? earlier.blockedSince : undefined;
    return [url, { ...unstamped, blockedSince: kept ?? now }];
  }));
}

/**
 * Whether the stand-off is for pull request `url` at `head`. PURE.
 * @param standoff the stand-off the run holds, if any
 * @param url the address of the pull request
 * @param head the commit the pull request is at
 */
export const isStandoffOf = (standoff: ViewStandoff | undefined, url: string, head: string): standoff is ViewStandoff => standoff?.url === url && standoff.head === head;

/** The longest a quoted line of the stand-off is in the note, in characters. */
const SAID_CHARS = 200;


/**
 * The stale blocks the board answers itself, as the line a feedback round carries: the run is one the board watches ({@link isWatched}) and the head has no stand-off, which has its own two routes and ends with a person.
 * What it leaves out, {@link staleBlockNote} says why. The cap on the board's rounds is not checked here: `feedbackRound` hands a run at the cap to the planner or to a person, naming the cap. PURE.
 * @param entry the run whose pull requests are read
 * @param now the time of this look
 */
export function blocksToAnswer(entry: ViewEntry, now: number): readonly StaleBlock[] {
  return isWatched(entry) ? staleBlocks(entry, now).filter((block) => !isStandoffOf(entry.standoff, block.url, block.head) && !wasAsked(entry, block)) : [];
}

/**
 * The stale blocks of a watched run `entry`, at time `now`, that the board has already asked the worker to answer (`blockAsked`), at a head that holds no stand-off: the worker answered and the block still stands, so a reply with no push is the worker contesting the review. The
 * watch reads the replies of these, and a stand-off it opens for one goes to the deciding agent, so the run never reaches a person for this. A head is asked about once: it holds a stand-off from then on, and reads Needs you as before once that has been decided. PURE.
 */
export function contestedBlocks(entry: ViewEntry, now: number): readonly StaleBlock[] {
  return isWatched(entry) ? staleBlocks(entry, now).filter((block) => !isStandoffOf(entry.standoff, block.url, block.head) && wasAsked(entry, block)) : [];
}

/**
 * The open pull requests of a finished run that is not parked which have sat changes requested at their recorded head for more than {@link STALE_BLOCK_MINUTES} minutes. A block that is a stand-off waits for both
 * of its routes to end before it is named. PURE.
 * @param entry the run whose pull requests are read
 * @param now the time of this look
 */
/**
 * Whether a pull request head has sat changes requested for longer than a stale block takes.
 * @param head the head, with the time its changes were requested (`blockedSince`, ms)
 * @param now the time of this look, in milliseconds
 */
const hasStoodSince = (head: PullHead, now: number): boolean =>
  head.review === "changes-requested" && head.blockedSince !== undefined && now - head.blockedSince > STALE_BLOCK_MINUTES * 60_000;

export function staleBlocks(entry: ViewEntry, now: number): readonly StaleBlock[] {
  if (entry.phase !== "finished" || isParked(entry)) return [];
  const stale: StaleBlock[] = [];
  for (const { url } of openPulls(entry)) {
    const head = entry.pullHeads?.[url];
    if (head !== undefined && hasStoodSince(head, now) && !doesStandoffHold(entry, entry.standoff, { url, head: head.head, now })) stale.push({ url, head: head.head });
  }
  return stale;
}

/**
 * Whether the stand-off of this pull request's head still has a route to go, so the flag waits: it is open and the board watches the run (the next watch routes it), or the planner has decided it within the limit (an upheld decision goes to
 * the worker next, an amended one to the reviewer). A stand-off whose rounds have both ended, or whose round failed, holds nothing: the flag fires once the block has stood the limit, as it always did. PURE.
 * @param entry the run the pull request belongs to
 * @param standoff the stand-off the run holds, if any
 * @param look the pull request's address, the commit it is at, and the time of this look
 * @param look.url the address of the pull request
 * @param look.head the commit the pull request is at
 * @param look.now the time of this look
 */
function doesStandoffHold(entry: ViewEntry, standoff: ViewStandoff | undefined, look: StandoffLook): boolean {
  const { url, head, now } = look;
  if (!isStandoffOf(standoff, url, head)) return false;
  if (standoff.stage === "open") return isWatched(entry);
  return standoff.stage === "planned" && now - (standoff.decidedAt ?? 0) <= STALE_BLOCK_MINUTES * 60_000;
}

/**
 * Whether the board has already started a round for this block's head ({@link ViewEntry.blockAsked}): it asks once for each head. PURE.
 * @param entry the run the block belongs to
 * @param block the stale block
 * @param block.url the address of the pull request
 * @param block.head the commit the pull request is blocked at
 */
const wasAsked = (entry: ViewEntry, { url, head }: StaleBlock): boolean => entry.blockAsked?.[url] === head;

/**
 * The line a feedback round carries for the blocks it answers, one for each pull request. PURE.
 * @param block the stale block
 * @param block.url the address of the pull request
 * @param block.head the commit the pull request is blocked at
 */
export const blockRoundLine = ({ url, head }: StaleBlock): string => `${pullLabel(url)} has sat changes requested at \`${head.slice(0, 8)}\` for more than ${STALE_BLOCK_MINUTES} minutes with no new push: answer the review, then push.`;

/**
 * The note for a finished run that is not parked and has an open pull request which has sat changes requested at its recorded head for more than {@link STALE_BLOCK_MINUTES} minutes and which the board CANNOT start a round for
 * ({@link noRoundBecause}): one sentence for each such pull request naming it and its head and why no round starts, or null when none has. A block that is a stand-off waits for both routes to end, and then says what the reviewer and the worker last said and what the deciding agent decided.
 * The minutes are not written in it, so the note is the same on every watch and the queue is not rewritten for a clock. PURE.
 * @param entry the run whose note this is
 * @param now the time of this look
 */
export function staleBlockNote(entry: ViewEntry, now: number): string | null {
  const blocked: string[] = [];
  for (const block of staleBlocks(entry, now)) {
    const why = noRoundBecause(entry, block);
    if (why !== null) blocked.push(`${pullLabel(block.url)} has sat changes requested at \`${block.head.slice(0, 8)}\` for more than ${STALE_BLOCK_MINUTES} minutes, with no new push and no run: ${why}${standoffAccount(entry.standoff, block.url, block.head)}`);
  }
  return blocked.length === 0 ? null : blocked.join("; ");
}

/**
 * Why the board cannot start the round that answers the stale block of `entry` at `block`, in the words after the note's colon. A block the board can start a round for gives no reason, and so no note. PURE.
 * The note itself makes the run read Needs you and so unwatched, so it is ignored here: without that, the run is one the board answers.
 * @param entry the run the block belongs to
 * @param block the stale block
 * @param block.url the address of the pull request
 * @param block.head the commit the pull request is blocked at
 */
function noRoundBecause(entry: ViewEntry, block: StaleBlock): string | null {
  if (isStandoffOf(entry.standoff, block.url, block.head)) return "a person decides";
  if (wasAsked(entry, block)) return "the board already asked the worker to answer it at this head, which has not moved: a person decides";
  const withoutNote = isStaleBlockNote(entry.handedBack) ? { ...entry, handedBack: undefined } : entry;
  if (!isWatched(withoutNote)) return entry.outcome?.kind === "draft-pr" ? "the pull request is a draft, and Approve starts the round that answers the review" : "the board does not start a round on a run that ended this way, and Respond to review does";
  return null;
}

/**
 * What the reviewer and the worker last said, and what the deciding agent decided, when the pull request's block is a stand-off: the card then tells the person what both routes came to. Empty when it is not one. PURE.
 * @param standoff the stand-off the run holds, if any
 * @param url the address of the pull request
 * @param head the commit the pull request is at
 */
function standoffAccount(standoff: ViewStandoff | undefined, url: string, head: string): string {
  if (!isStandoffOf(standoff, url, head)) return "";
  const planner = standoff.planner === undefined ? "the deciding agent was not asked" : `the deciding agent ${standoff.planner.decision}: ${saidOf(standoff.planner.reason)}`;
  return `. The reviewer last said: ${saidOf(standoff.reasons)}; the worker last said: ${standoff.reply === null ? "nothing on the pull request" : saidOf(standoff.reply)}; ${planner}`;
}

/**
 * The first words of what was said, on one line and cut. PURE.
 * @param text what was said on the pull request, or in its review
 */
function saidOf(text: string): string {
  const line = text.split("\n").map((each) => each.trim()).find((each) => each !== "" && !each.startsWith("**Review of")) ?? text.trim();
  return line.length > SAID_CHARS ? `${line.slice(0, SAID_CHARS - 1)}…` : line;
}
