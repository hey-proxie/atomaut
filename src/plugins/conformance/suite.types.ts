/** A check that applies only to an implementation that has the operation: `applies` says so, and `reason` is what a skip says. */
export type Conditional<Subject> = Readonly<{ applies: (subject: Subject) => boolean; reason: string; run: Run<Subject> }>;

export type ConformanceResult = Readonly<{ passed: readonly string[]; skipped: readonly Skipped[] }>;

/** One check: it throws (or rejects) with a message when the implementation is wrong. */
export type Run<Subject> = (subject: Subject) => unknown;

export type Skipped = Readonly<{ check: string; reason: string }>;

export type Tally = { failures: { check: string; message: string }[]; passed: string[]; skipped: Skipped[] };
