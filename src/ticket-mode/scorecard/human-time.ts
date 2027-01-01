/**
 * What the scorecard reads of the people a ticket needed (HEY-636): their acts on the board, the cards that asked for one, and the waits for a reply. PURE.
 *
 * Active human minutes are an ESTIMATE from the times of the acts: acts at most {@link SAME_SITTING_MS} apart are one stretch, counted from {@link LEAD_MS} before its first act to its last. The acts of every ticket are laid on one line first, so one person's time is never counted twice.
 */
import type { Window } from "../retro-figures/figures.types.ts";
import type { RetroEvent } from "../retro-figures/record.types.ts";
import type { Card, Reply } from "./scorecard.types.ts";

const MINUTE_MS = 60_000;

export const SAME_SITTING_MS = 10 * MINUTE_MS;
export const LEAD_MS = 2 * MINUTE_MS;
/** How long after a card the same question asked again is a repeat. */
export const REPEAT_MS = 30 * 86_400_000;

/** What ends a wait for a reply: an answer, or the run going on. */
const ENDS_A_REPLY_WAIT: ReadonlySet<RetroEvent["kind"]> = new Set<RetroEvent["kind"]>(["answered", "auto-answered", "resumed", "pane-input", "round", "requeued", "queued"]);

/** Whether an event of `kind`, done `by` whom and for `why`, is something a person did on the board: an answer, typing into a pane, a round their word queued, or their retry. PURE. */
export function isPersonAct({ kind, by, why }: RetroEvent): boolean {
  if (by === "board") return false;
  if (kind === "answered" || kind === "pane-input") return true;
  if (kind === "round") return by === "person";
  return why === "retry";
}

/** The cards among `events` that asked a person for something, each once. PURE. */
export function cardsOf(events: readonly RetroEvent[]): Card[] {
  const cards = events.filter(({ kind }) => kind === "needs-you").map(({ at, fingerprint }): Card => ({ at, fingerprint: fingerprint ?? null }));
  return new Map(cards.map((card) => [card.at, card])).values().toArray();
}

const stillOpen = (from: number | null): Reply[] => (from === null ? [] : [{ from, to: null }]);

/** Each wait for a reply in the `events` of one ticket, from a card to the next answer or resume: a card raised while one waits is the same wait. One with no end has `to` null. PURE. */
export const repliesOf = (events: readonly RetroEvent[]): Reply[] => pairedReplies(events.toSorted((one, two) => one.at - two.at));

/** Whether an event of `kind` closes the card waited on: an answer or a resume, or a merge, which leaves it with no reply. PURE. */
const doesCloseCard = (kind: RetroEvent["kind"]): boolean => kind === "merged" || ENDS_A_REPLY_WAIT.has(kind);

/** {@link repliesOf} over events `inOrder` of their times. PURE. */
function pairedReplies(inOrder: readonly RetroEvent[]): Reply[] {
  const replies: Reply[] = [];
  let from: number | null = null;
  for (const { kind, at } of inOrder) {
    if (kind === "needs-you") from ??= at;
    else if (from !== null && doesCloseCard(kind)) {
      replies.push({ from, to: kind === "merged" ? null : at });
      from = null;
    }
  }
  return [...replies, ...stillOpen(from)];
}

/** The estimated time a person was at work, from the times of their `acts`. PURE. */
export function activeMs(acts: readonly number[]): number {
  let total = 0;
  let last = -Infinity;
  const inOrder = acts.toSorted((one, two) => one - two);
  for (const at of inOrder) {
    total += at - last <= SAME_SITTING_MS ? at - last : LEAD_MS;
    last = at;
  }
  return total;
}

/** How much of the window from `since` to `until` the ended `replies` of one ticket cover. PURE. */
export const waitedMs = (replies: readonly Reply[], { since, until }: Window): number =>
  replies.reduce((sum, { from, to }) => sum + (to === null ? 0 : Math.max(0, Math.min(to, until) - Math.max(from, since))), 0);
