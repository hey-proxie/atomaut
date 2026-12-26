/** The ticket filed or linked for an id, and when. */
export type Filed = Readonly<{ key: string; filedAt: number }>;

/** A finding the board dropped: when, why, its title and the run that found it. */
export type Dropped = Readonly<{ at: number; reason: string; title: string; runKey: string }>;

/** A filed finding's ticket (HEY-324): its line of descent (nearest first), its title, when it was filed, whether the board leaves it in the backlog, whether it keeps today's way (`exempt`), and whether it has `left` its chain's line. */
export type Descent = Readonly<{ line: readonly string[]; title: string; at: number; parked: boolean; exempt?: true; left?: true }>;

/** The ledger: see the file's comment. */
export type FilingLedger = Readonly<{
  seen: Readonly<Record<string, number>>;
  filed: Readonly<Record<string, Filed>>;
  quiet: Readonly<Record<string, number>>;
  perDay: Readonly<Record<string, number>>;
  unconfirmed?: Readonly<Record<string, string>>;
  compared?: Readonly<Record<string, number>>;
  dropped?: Readonly<Record<string, Dropped>>;
  descent?: Readonly<Record<string, Descent>>;
  descentCheckedAt?: number;
}>;

/** What a filing records: the ticket's `key`, the time `now`, and whether it `counted` against the day's cap (a ticket filed does, one only linked does not). */
/** A filing the ledger keeps: its key, when it was made, and whether it counts toward the tracker limit. */
export type Filing = Readonly<{ key: string; now: number; counted: boolean }>;
