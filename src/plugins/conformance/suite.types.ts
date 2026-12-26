/** A check that applies only to an implementation that has the operation: `applies` says so, and `reason` is what a skip says. */
export type Conditional<Subject> = Readonly<{ applies: (subject: Subject) => boolean; reason: string; run: Run<Subject> }>;

export type ConformanceResult = Readonly<{ passed: readonly string[]; skipped: readonly Skipped[] }>;

/** One check: it throws (or rejects) with a message when the implementation is wrong. */
export type Run<Subject> = (subject: Subject) => unknown;

export type Skipped = Readonly<{ check: string; reason: string }>;

/** One failed check and the message it threw. */
export type CheckFailure = { check: string; message: string };

/** Every check of a run so far: the failures, the passed names and the skipped ones. */
export type Tally = { failures: CheckFailure[]; passed: string[]; skipped: Skipped[] };

/** A thunk that runs a check later; the check throws or rejects when the implementation is wrong. */
export type DeferredCall = () => unknown;

/** The tables a suite runs: its shape check, its always checks and its conditional checks. */
export type CheckTables<Subject> = Readonly<{
  shape: Run<Subject>; always: Readonly<Record<string, Run<Subject>>>; conditional?: Readonly<Record<string, Conditional<Subject>>>;
}>;

/** What a suite runs its checks with: the subject, its tables and the tally the checks add to. */
export type CheckRunInput<Subject> = Readonly<{ subject: Subject; tables: CheckTables<Subject>; tally: Tally }>;
