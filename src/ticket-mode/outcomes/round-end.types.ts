import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { CutLine, ModelTokens, OutcomeRecord, OutcomeRound, OutcomeRun, TranscriptRead } from "./index.types.ts";
import type { InputOutput } from "./round-tokens.types.ts";

/** What the end of a round records for one ticket of the run: its run with the round added, the tokens its Properties show, and its outcome record, or why there is none. */
export type RoundEnd = Readonly<{ outcomeRun: OutcomeRun; tokens?: InputOutput } & ({ record: OutcomeRecord; cut: readonly CutLine[] } | { unread: string })>;

/** What a round's end is given: the tickets of the run, the watched one, the transcript, the outcomes and the clock. */
export type RoundEndInput = Readonly<{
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

/** The round end one member of the run records. */
export type RoundEndOf = Readonly<Omit<RoundEndInput, "members" | "watched" | "read"> & {
  member: Entry;
  index: number;
  count: number;
  spent: ModelTokens | null;
  batch: string | undefined;
  unread: string | null;
  cut: readonly CutLine[];
}>;

/** A member of the run, the round it ended with and where it sits in its batch. */
export type RunOfInput = Readonly<{ member: Entry; round: OutcomeRound; index: number; count: number; batch: string | undefined; now: number }>;
