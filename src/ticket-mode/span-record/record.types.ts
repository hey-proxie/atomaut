/** A time the board was watching: readings at most GAP_MS apart, from the first to the last. */
export type Interval = Readonly<{ from: number; to: number }>;

/** A span that ended: the condition for `id` held from `since` until `until`. `label` says what held it, as it read at the last reading. */
export type Span = Readonly<{ id: string; label: string; since: number; until: number }>;

/** A span that has not ended, last `seen` at a reading. */
export type OpenSpan = Readonly<{ id: string; label: string; since: number; seen: number }>;

/** The record: when it began, when the board was watching, the spans open now by id, and the ones that ended. */
export type SpanRecord = Readonly<{ since: number; covered: readonly Interval[]; open: Readonly<Record<string, OpenSpan>>; spans: readonly Span[] }>;

/** What a check's detector reports as holding at a reading. `since` is when it began, for a detector that knows; without it the span begins at the reading. */
export type Holding = Readonly<{ id: string; label: string; since?: number }>;

/** When a span began, and when it ended if it has ended. */
export type SpanTimes = Readonly<{ since: number; until?: number }>;

/** One reading of a check: the time `at`, what `holding` at that time, and the `keepFromMs` a span must last to be kept. */
export type Reading = Readonly<{ at: number; holding: readonly Holding[]; keepFromMs: number }>;

/** The longest span over the limit and what it is, for a verdict that fails. */
export type Breach = Readonly<{ id: string; label: string; since: number; length: number; open: boolean }>;

/** A stretch of the window the board was not watching: when it began and how long it lasted. */
export type Gap = Readonly<{ from: number; ms: number }>;

/** A verdict of a check over the window ending at `now`: a breach seen, not decided (and why), or a pass. */
export type Verdict =
  | Readonly<{ kind: "fail"; breach: Breach; count: number }>
  | Readonly<{ kind: "undecided"; began: number; coveredDays: number; downMs: number; longestGap: Gap | null; count: number }>
  | Readonly<{ kind: "pass"; count: number; longest: Breach | null; began: number }>;

/** What an undecided verdict is read from: the `now` it is for, the gaps in the coverage, the longest of them, and the spans read. */
export type UndecidedInput = Readonly<{ now: number; gaps: readonly Gap[]; longestGap: Gap | null; count: number }>;

/** What the holding of a test's board is at a reading time. */
export type HoldingsAt = (time: number) => Holding[];
