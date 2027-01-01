/**
 * A check run in a copy: it catches a fault when it then exits non-zero, or, for one that is advice, prints `finds`. Its baseline is the copy as it is, or, when `controlled`, the copy with the
 * fault's harmless twin: a check of the change has nothing to look at until something has changed.
 */
export type Check = Readonly<{ name: string; command: readonly string[]; environment?: Readonly<Record<string, string>>; finds?: RegExp; controlled?: boolean }>;

/** One fault to plant: the file it goes in, how its text changes, the change of the same place that breaks no rule, and the narrow checks of the rule it breaks. */
export type Fault = Readonly<{ name: string; path: string; plant: (text: string) => string; harmless: (text: string) => string; checks: readonly Check[] }>;

/** What one check said of one fault. `not run` is a check that already failed, or already found something, with no fault in place. */
export type Outcome = Readonly<{ fault: string; check: string; result: "caught" | "missed" | "not run"; said: string }>;

/** Where one fault's copy is made, and what is run in it. */
export type CopyRun = Readonly<{ directory: string; checks: readonly Check[] }>;

/** One run of a check in a copy: whether it failed or found something, whether it did its work, and the line that sums it up. */
export type Ran = Readonly<{ isFlagged: boolean; isDone: boolean; said: string }>;

/** A check with what it said before the fault was planted. */
export type Baseline = Readonly<{ check: Check; before: Ran }>;

/** Which faults to plant, by name, and which further checks to ask of each. */
export type Chosen = Readonly<{ names?: readonly string[]; further?: readonly Check[] }>;
