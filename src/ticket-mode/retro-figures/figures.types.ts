import type { MergedPullsRepository } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { OutcomeRecord, PriceRow } from "../outcomes/index.types.ts";
import type { SendBack } from "../paperwork/send-backs.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Scorecard } from "../scorecard/scorecard.types.ts";
import type { SpanRecord } from "../span-record/record.types.ts";
import type { WaitDays } from "../wait-days/record.types.ts";
import type { RetroRecord } from "./record.types.ts";

/** A stretch of time in ms: `since` is part of it, `until` is not. */
export type Window = Readonly<{ since: number; until: number }>;

/** A removal from the merge queue, with the test that failed where it was read. */
export type QueueRemoval = Readonly<{ url: string; at: number; reason: string; test: string | null }>;

/** What the figures are worked out from. A source that was not read is null, and `notRead` says why in the answer. */
export type Sources = Readonly<{
  record: RetroRecord | null;
  outcomes: readonly OutcomeRecord[] | null;
  sendBacks: readonly SendBack[] | null;
  waitDays: WaitDays | null;
  stalls: readonly SpanRecord[] | null;
  pulls: readonly MergedPullsRepository[] | null;
  removals: readonly QueueRemoval[];
  /** Whether every day of the period before was read from the code host. */
  pullsBeforeRead: boolean;
  /** The repositories the board names, each `owner/name`. */
  repositories: readonly string[];
  notRead: readonly string[];
  /** What the scorecard reads besides (HEY-636): absent where no scorecard is asked for. */
  scorecardReads?: ScorecardReads;
}>;

/** The board's queue and price table, each null when it was not read. */
export type ScorecardReads = Readonly<{ queue: Queue | null; prices: readonly PriceRow[] | null }>;

/** A time figure of one repository: median and 9 in 10, in ms, the runs or pull requests behind it, and the figure of the period before (null when that is not covered). */
export type Duration = Readonly<{
  name: string; median: number | null; p9: number | null; count: number; leftOut: number; runs: readonly string[];
  before: Readonly<{ median: number | null; p9: number | null; count: number }> | null;
}>;

export type TallySection = "sent-back" | "reason" | "held" | "queue" | "test" | "warning" | "file";

/** A count: how many, the hours of a file's waits, the runs behind it, and the same count (hours, for a file) of the period before, null when that is not covered. */
export type Tally = Readonly<{ section: TallySection; name: string; count: number; hours?: number; runs: readonly string[]; before: number | null }>;

export type RetroAnswer = Readonly<{
  since: number; until: number; previousSince: number;
  time: readonly Readonly<{ repository: string; figures: readonly Duration[] }>[];
  /** How many runs have work in two repositories or more, and so count in each. */
  inTwoRepositories: number;
  tallies: readonly Tally[];
  /** What the figures do not cover, or could not read. */
  /** Whether every source was read. */
  isWhole: boolean;
  notes: readonly string[];
  /** Autonomy and quality (HEY-636), in the answers of the route; absent from one worked out with no queue. */
  scorecard?: Scorecard;
}>;

/** One stretch measured: its repository, its figure, how long it took (null for one with an end missing) and the run behind it. */
export type Sample = Readonly<{ repository: string; figure: string; ms: number | null; run: string; at: number }>;

/** One thing counted: in which section, under which name, when, of which run, and the hours it stands for. */
export type Mark = Readonly<{ section: TallySection; name: string; at: number; run: string; hours?: number }>;

/** A period and the one before it. */
export type Windows = Readonly<{ window: Window; before: Window }>;

/** Whether the source named holds records for the whole of the period before. */
export type IsCovered = (source: string) => boolean;

/** A stretch of one ticket before it is put under its repositories. */
export type Stretch = Readonly<{ figure: string; ms: number | null; ticket: string; at: number }>;

/** A stretch before its ticket is named. */
export type UnnamedStretch = Omit<Stretch, "ticket">;

/** How the words are cut: how many runs a line names. */
export type Shown = Readonly<{ runs: number }>;

/** How much of a stretch waits cover, and how far they reach. */
export type Coverage = Readonly<{ covered: number; reached: number }>;

/** The sources the board holds itself. */
export type OwnSources = Omit<Sources, "pulls" | "removals" | "pullsBeforeRead">;
