// @ts-check

import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { type OutcomeRecord, outcomeRecordOf, type OutcomeRound, type OutcomeRun, type OutcomeSubject } from "./outcome-record.ts";
import { batchShare, inputOutputOf, roundTokens, type TranscriptRead } from "./round-tokens.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** What the end of a round records for one ticket of the run: its run with the round added, the tokens its Properties show, and its outcome record, or why there is none. */
export type RoundEnd = Readonly<{ outcomeRun: OutcomeRun; tokens?: Readonly<{ input: number; output: number }> } & ({ record: OutcomeRecord } | { unread: string })>;

type RoundEndInput = Readonly<{
  /** The tickets of the run, in the batch's order: one for a run of one ticket. */
  members: readonly Entry[];
  /** The ticket the run is watched through, whose run says where this round's turns begin. */
  watched: Entry;
  /** The run's transcript, read once. */
  read: TranscriptRead;
  /** How the round ended for each ticket, by key: a batch's planner may plan one ticket and ask about another. */
  outcomeOf: (key: string) => string;
  /** The pull requests the round's outcome names, by address: none for a planning run. */
  pulls?: readonly string[];
  session?: string;
  now: number;
}>;

/**
 * What the end of this round records for each of `members`, by key (A11-430). The round's tokens are the turns its transcript holds since the run's previous round ended; a batch's are split
 * across its tickets by {@link batchShare}, so the shares add up to the run's. A round whose transcript cannot be read writes no record: its tokens are unknown and a record would say 0. It is still added to the run, marked `unread`, so the next round counts only its own turns. A parked round a person answered counts no time, since its own start is unknown. PURE.
 * @param input the round's inputs
 * @param input.members the tickets of the run, in the batch's order
 * @param input.watched the ticket the run is watched through, whose run says where this round's turns begin
 * @param input.read the run's transcript, read once
 * @param input.outcomeOf how the round ended for a ticket, by its key
 * @param input.pulls the pull requests the round's outcome names, by address
 * @param input.session the session the round ran in
 * @param input.now when the round ended
 */
export function roundEndsOf({ members, watched, read, outcomeOf, pulls, session, now }: RoundEndInput): Map<string, RoundEnd> {
  const spent = spentOf(watched, read);
  const batch = members.length > 1 ? watched.batch : undefined;
  const unread = "unreadable" in read ? read.unreadable : null;
  return new Map(members.map((member, index) => [member.ticket.key, endOf({ member, index, count: members.length, spent, batch, unread, outcomeOf, pulls, session, now })] as const));
}

/**
 * The tokens the round's turns hold, or null when the transcript cannot be read.
 * @param watched the ticket the run is watched through
 * @param read the run's transcript
 */
function spentOf(watched: Entry, read: TranscriptRead): ReturnType<typeof roundTokens> | null {
  const after = watched.outcomeRun?.rounds.at(-1)?.endedAt;
  return "turns" in read ? roundTokens(read.turns, after) : null;
}

/** The round end one member of the run records. */
type RoundEndOf = Readonly<Omit<RoundEndInput, "members" | "watched" | "read"> & {
  member: Entry;
  index: number;
  count: number;
  spent: ReturnType<typeof roundTokens> | null;
  batch: string | undefined;
  unread: string | null;
}>;

/**
 * What the round records for one member of the run.
 * @param input the member and the round's facts
 */
function endOf(input: RoundEndOf): RoundEnd {
  const { member, index, count, spent, batch, unread, outcomeOf, pulls, session, now } = input;
  const startedAt = startedAtOf(member);
  const tokens = spent === null || batch === undefined ? spent : batchShare(spent, index, count);
  const round: OutcomeRound = { startedAt, endedAt: now, outcome: outcomeOf(member.ticket.key), ...(session === undefined ? {} : { session }), ...(unread === null ? {} : { unread }), ...(tokens === null ? {} : { tokens }) };
  const outcomeRun: OutcomeRun = runOf({ member, round, index, count, batch, now });
  const record = outcomeRecordOf(outcomeSubjectOf(member, pulls), outcomeRun);
  const shown = outcomeRun.rounds.some((each) => each.tokens !== undefined) ? { tokens: inputOutputOf(record.tokens) } : {};
  return unread === null ? { outcomeRun, ...shown, record } : { outcomeRun, ...shown, unread };
}

/**
 * When the member's round started, or null when that is not known: it has no start, or it began before its previous round ended.
 * @param member the ticket's entry
 */
function startedAtOf(member: Entry): number | null {
  const previousEnd = member.outcomeRun?.rounds.at(-1)?.endedAt;
  const startUnknown = member.startedAt === undefined || (previousEnd !== undefined && member.startedAt < previousEnd);
  return startUnknown ? null : member.startedAt;
}

function runOf({ member, round, index, count, batch, now }: Readonly<{ member: Entry; round: OutcomeRound; index: number; count: number; batch: string | undefined; now: number }>): OutcomeRun {
  const before = member.outcomeRun;
  const carried = before === undefined ? {} : withoutKeys(before, "batch");
  return { ...carried, since: before?.since ?? member.ciSince ?? member.startedAt ?? now, rounds: [...(before?.rounds ?? []), round],
    ...(batch === undefined ? {} : { batch: { id: batch, share: index + 1, of: count } }) };
}

/**
 * What `entry`'s run is known by apart from its rounds (A11-430): its ticket, model and effort, repositories, labels and pull requests, those the queue holds and `pulls`, the ones this round's
 * outcome names. PURE.
 * @param entry the ticket's entry, whose run this describes
 * @param pulls the pull requests the round's outcome names, none by default
 */
export function outcomeSubjectOf(entry: Entry, pulls: readonly string[] = []): OutcomeSubject {
  const prs = [...new Set([...pullsOf(entry).map(({ url }) => url), ...pulls])];
  return { ticket: entry.ticket.key, model: entry.model, effort: entry.effort, repos: reposOf(entry), labels: (entry.ticket.labels ?? []).map(({ name }) => name), prs };
}

/**
 * The repositories a run's work is in: those its worker made worktrees in, or else the one it was planned for. PURE.
 * @param entry the run's entry, whose repositories these are
 */
function reposOf(entry: Entry): readonly string[] {
  if (entry.repos.length > 0) return entry.repos;
  const planned = entry.plannedRepo ?? entry.projectRepo;
  return typeof planned === "string" ? [planned] : [];
}
