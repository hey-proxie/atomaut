import type { SendBack } from "../paperwork/send-backs.types.ts";
import type { Lesson } from "../retro/lessons-store.types.ts";
import type { TicketFacts } from "../scorecard/scorecard.types.ts";

/** A repository's daily lesson. */
export type RepositoryLesson = Lesson & Readonly<{ repository: string }>;

/** What the ranking is worked out from, for the window from `since` to `until`. */
export type RankInput = Readonly<{
  sendBacks: readonly SendBack[];
  lessons: readonly RepositoryLesson[];
  /** The tickets with work in the window, each with what the scorecard reads of it. */
  tickets: readonly TicketFacts[];
  /** The reasons several places of finished tickets share, as the filing pass holds them for the owner (HEY-656). */
  causes?: readonly Problem[];
  /** The ticket of each pull request, by address. */
  ticketByPull: ReadonlyMap<string, string>;
  /** From when the record holds what people did; absent when it holds none. */
  personSince?: number;
  since: number;
  until: number;
}>;

/** One problem and the tickets that had it. `fingerprint` is its kind with the reason or the lesson's id. */
export type Problem = Readonly<{
  fingerprint: string;
  label: string;
  tickets: readonly string[];
  /** Set when there may be more tickets than these. */
  atLeast?: true;
}>;

/** What impact is counted in: one list never mixes the two. */
export type Measure = "minutes" | "rounds";

/** The median of a ticket with a problem less the median of a ticket without it; null where either is not known. */
export type Deltas = Readonly<{
  minutes: number | null;
  rounds: number | null;
  dollars: number | null;
  /** Set when some spend behind `dollars` could not be read or priced: it compares the priced spend only. */
  pricedOnly?: true;
}>;

/** What one figure is of a ticket, or null when it is not known. */
export type TicketFigure = (ticket: TicketFacts) => number | null;

/** Every problem of a window, and the send-backs that could be put to no ticket. */
export type Problems = Readonly<{ problems: readonly Problem[]; unattributed: number }>;

export type Measured = Problem & Readonly<{ deltas: Deltas }>;

export type RankedProblem = Problem & Readonly<{
  deltas: Deltas;
  /** Tickets times the impact in the list's measure, 0 for an impact of 0 or less, null when it is not known. */
  score: number | null;
  /** The other ranked problems that share tickets with it, and how many. */
  shares: readonly Readonly<{ fingerprint: string; tickets: number }>[];
}>;

export type NotRanked = Readonly<{ fingerprint: string; label: string; tickets: number; why: string }>;

export type Ranking = Readonly<{
  since: number;
  until: number;
  measure: Measure;
  ranked: readonly RankedProblem[];
  notRanked: readonly NotRanked[];
  /** Send-backs of pull requests no ticket on record opened. */
  unattributed: number;
}>;
