import type { OutcomeRun } from "../outcomes/index.types.ts";
import type { RoundEnd } from "../outcomes/round-end.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** The options of a run's round ends: the tickets the run holds, how each ended, and the pull requests it ends with. */
export type RoundEndsOptions = { members: readonly Entry[]; outcomeOf: (key: string) => string; pulls?: readonly string[] };

/** The part of a run that a round's end records: its outcome record and the tokens it spent. */
export type RecordedRound = Readonly<{ outcomeRun?: OutcomeRun; tokens?: Entry["tokens"] }>;

/** The round ends, the ticket and the time of a report that a round's transcript could not be read. */
export type UnreadReport = { ends: ReadonlyMap<string, RoundEnd>; key: string; at: number };

/** A round end that made an outcome record. */
export type RecordedEnd = Extract<RoundEnd, { record: unknown }>;
