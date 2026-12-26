/** What a test sets and reads of the fake's contract 1.11 upkeep (A11-535). */
export type FakeUpkeepControls = Readonly<{
  /** Close the ticket `key` in `statusType` (completed or canceled) at `at` (ms), as the tracker would have recorded it. */
  closeAt: (key: string, statusType: "completed" | "canceled", at: number) => void;
  /** Whether `archive` archived the ticket `key`. */
  isArchived: (key: string) => boolean;
  /** Set the plan's `limit` that `activeTicketCount` answers: null, the default, for a plan with none. */
  setLimit: (limit: number | null) => void;
}>;

/** The fake's plan: the limit its active count is judged against, null for a plan with none. */
export type UpkeepPlan = { limit: number | null };
