// @ts-check
import type { Measure } from "./readiness-check.ts";

/** How one ticket's runs went: how many runs it had, their rounds, the rounds that ended needing a person, and how often its plan was written again. */
export type TicketHistory = Readonly<{ ticket: string; runs: number; rounds: number; needsYou: number; replans: number }>;

/** A ticket of the set with its score, or null when the scorer could not score it (it is then left out of the comparison and said). */
export type CheckedTicket = TicketHistory & Readonly<{ score: number | null }>;

/** A checked ticket whose score the scorer did make. */
export type ScoredTicket = CheckedTicket & Readonly<{ score: number }>;

/** One side of the comparison: how many tickets, and each measure's mean over them (null for no ticket). */
export type GroupMeans = Readonly<{ tickets: number } & Record<Measure, number | null>>;

/** The measures on which the low tickets show a link, and the ones on which they did better. */
export type LinkMeasures = Readonly<{ linked: readonly Measure[]; against: readonly Measure[] }>;

/** The result's score: how many tickets were checked and scored, both sides' means, the measures that show a link, the ones that go against it, and whether that meets the bar. */
export type LinkScore = Readonly<{ checked: number; scored: number; low: GroupMeans; rest: GroupMeans; linked: readonly Measure[]; against: readonly Measure[]; meetsBar: boolean }>;

/** The file paths the check reads and writes, for one host and one checkout. */
export type CheckPaths = Readonly<{ set: string; full: string; public: string; askIn: string }>;

/** One ticket as the full result keeps it, on the host: its history, its score or why it has none, and the model's reasons. */
export type CheckedResult = CheckedTicket & Readonly<{ reasons: readonly string[]; failed?: string }>;

/** The result the check stores beside its set: when and how it ran, every ticket, the score and its verdict. */
export type CheckResult = Readonly<{ ranAt: string; sha: string; model: string; capped: boolean; score: LinkScore; verdict: string; tickets: readonly CheckedResult[] }>;

/** The result as it is checked in to the public repository: keys, scores and the board's counts, with no reason and no text from the tickets. */
export type PublicResult = Omit<CheckResult, "tickets"> & Readonly<{ tickets: readonly CheckedTicket[] }>;

/** The options of one outcome record the tests write: its rounds, the rounds handed to a person, and when it was written. */
export type RecordOptions = Readonly<{ rounds: number; needsYou?: number; at?: number }>;

/** The options of one checked ticket the tests write: its rounds, and the fields that differ from the defaults. */
export type TicketOptions = Readonly<{ rounds: number } & Partial<CheckedTicket>>;
