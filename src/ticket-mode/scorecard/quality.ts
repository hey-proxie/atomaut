/**
 * The two figures of quality of the scorecard (HEY-636): rollbacks and escaped defects, from what the descriptions of merged pull requests say they follow. PURE.
 *
 * A ROLLBACK is a merged pull request of a ticket that a later one reverts, by GitHub's own "Reverts" line. An ESCAPED DEFECT is a merged pull request whose "Caused-by:" line names one of a ticket, or the ticket. Each is dated at the later merge, and counts within {@link FOLLOW_UP_MS} of the earlier one.
 */
import type { MergedPullsRepository } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { Charged, FollowUp, FollowUps, IsNaming, Measured, Period, TicketFacts, TicketMerge } from "./scorecard.types.ts";

const DAY_MS = 86_400_000;

/** How long after a merge a revert of it, or a fix that names it, is charged to its ticket. */
export const FOLLOW_UP_DAYS = 14;
export const FOLLOW_UP_MS = FOLLOW_UP_DAYS * DAY_MS;

const STILL_OPEN = `successful tickets still open to follow-up, their ${FOLLOW_UP_DAYS} days not ended`;
const NO_CAUSED_BY = `no Caused-by: line of the period names a merge of the ${FOLLOW_UP_DAYS} days before it`;
const ROLLBACKS_MISSING = "no rollback is on record, and what part of the merged pull requests follow was not read";

/** What the merged `pulls` say they follow, each once, and whether every one of every repository says it; null when none that was read does. PURE. */
export function followUpsOf(pulls: readonly MergedPullsRepository[]): FollowUps {
  const merged = pulls.flatMap((repository) => repository.pulls ?? []);
  const said = merged.flatMap(({ url, mergedAt, follows }): FollowUp[] => (follows === undefined ? [] : [{ url, at: Date.parse(mergedAt), ...follows }]));
  const isNeverSaid = said.length === 0 && merged.length > 0;
  return { list: isNeverSaid ? null : new Map(said.map((each) => [each.url, each])).values().toArray(), isWhole: said.length === merged.length && pulls.every((repository) => repository.pulls !== null) };
}

/** The pull requests of tickets that one of the `period` reverted. PURE. */
export function rollbacks(period: Period): Measured {
  const charged = chargedIn(period, ({ reverts }, { url }) => reverts.includes(url));
  const reverted = new Map(charged.map((each) => [each.url, each]));
  const measured = measuredOf(period, reverted.size, charged);
  return reverted.size === 0 && !period.followUps.isWhole ? { ...measured, value: null, numerator: null, unknown: ROLLBACKS_MISSING } : measured;
}

/** The pull requests of the `period` whose Caused-by: line names a merge of a ticket. Always a floor, since a defect nobody linked is not seen, and unknown rather than 0. PURE. */
export function escapedDefects(period: Period): Measured {
  const charged = chargedIn(period, ({ causedBy }, { url, ticket }) => causedBy.includes(url) || causedBy.includes(ticket));
  const fixes = new Set(charged.map(({ by }) => by));
  const measured = measuredOf(period, fixes.size, charged);
  return fixes.size === 0 ? { ...measured, value: null, numerator: null, unknown: NO_CAUSED_BY } : { ...measured, atLeast: true };
}

/** The merges of `tickets` that `isNaming` finds named by one of the `followUps` of the `window`, each merged within {@link FOLLOW_UP_MS} before it. PURE. */
function chargedIn({ window, tickets, followUps }: Period, isNaming: IsNaming): Charged[] {
  const merges = tickets.flatMap(({ ticket, merged }) => merged.map((merge) => ({ ...merge, ticket })));
  const dated = (followUps.list ?? []).filter(({ at }) => at >= window.since && at < window.until);
  return dated.flatMap((followUp) => merges
    .filter((merge) => merge.url !== followUp.url && merge.at < followUp.at && followUp.at - merge.at <= FOLLOW_UP_MS && isNaming(followUp, merge))
    .map(({ ticket, url }) => ({ ticket, url, by: followUp.url })));
}

/** `count` of the merges of `tickets` that a follow-up of the `window` could be charged to, `charged` naming the tickets, with the successes a follow-up may still come for. PURE. */
function measuredOf({ window, tickets }: Period, count: number, charged: readonly Charged[]): Measured {
  const isExposed = ({ at }: TicketMerge): boolean => at >= window.since - FOLLOW_UP_MS && at < window.until;
  const exposed = new Set(tickets.flatMap(({ merged }) => merged.filter(isExposed).map(({ url }) => url)));
  const open = tickets.filter((ticket) => isStillOpen(ticket, window));
  const leftOut = open.length === 0 ? [] : [{ why: STILL_OPEN, count: open.length }];
  return { value: count, numerator: count, denominator: exposed.size, leftOut, tickets: [...new Set(charged.map(({ ticket }) => ticket))] };
}

/** Whether the `standing` of a ticket is a success between `since` and `until` so late that its days of follow-up have not ended at `until`. PURE. */
const isStillOpen = ({ standing }: TicketFacts, { since, until }: Period["window"]): boolean =>
  standing.kind === "success" && standing.at >= since && standing.at < until && standing.at + FOLLOW_UP_MS > until;
