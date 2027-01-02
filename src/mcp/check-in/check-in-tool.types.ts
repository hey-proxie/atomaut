/** What a run of work answers with, and how many timers were set for the part time. */
export type TimedWork<T> = Readonly<{ result: T; timers: number }>;

/** A timer callback, as the fake timers call it. */
export type TimerDone = () => void;

/** The global timer that a test has swapped for its own, with the handle that puts the real one back. */
export type SwappedTimer = { mock: { restore: () => void } };

/** The check-in as `board_status` returns it with detail: true. */
export type CheckInRecordJson = { counts: unknown; items: unknown[]; changes: unknown[]; errors: unknown[]; running: unknown[]; queued: unknown[] };

/** The check-in with detail: true when a paperwork hold is named. */
export type PaperworkHoldsJson = { paperworkHolds: unknown[] };

/** The check-in with detail: true when a stuck ask is named. */
export type AsksJson = { asks: unknown[] };

/** The waiting rounds and queued runs of a `detail: true` answer (HEY-450). */
export type WaitingRoundsJson = Readonly<{ waitingRounds: unknown; queued: unknown }>;

/** The held pull requests of a `detail: true` answer (HEY-679). */
export type HeldPullsJson = Readonly<{ heldPulls: readonly Readonly<{ key: string; heldMs: number }>[] | null }>;

/** A `detail: true` answer that had to drop held pull requests. */
export type TrimmedHeldPullsJson = Readonly<{ heldPulls: readonly Readonly<{ key: string }>[]; omitted: Readonly<{ heldPulls: Readonly<{ dropped: number; get: string }> }> }>;

/** The check-in with detail: true when the board counts the held findings (HEY-674). */
export type HeldFindingsJson = { heldFindings: unknown };
/** The part of the `detail: true` record that says what triage did. */
export type TriageJson = { triage: unknown };
