// @ts-check

/** One pass on rerun: the test or step that failed (`test`), the check it failed in, the run's address, the head it failed at and the pull request, and when the rerun passed (epoch milliseconds). */
export type Flake = Readonly<{ test: string; check: string; run: string; head: string; pull: string; at: number }>;

/** A test that needs a fix: how many times it flaked in the window, when it last did, and the runs that did. */
export type FlakyTest = Readonly<{ test: string; check: string; count: number; last: number; runs: readonly string[] }>;

/**
 * What `/api/flakes` and `doctor` read: the tests that need a fix, the worst first. `unreadable` says why the log could not be read (and `tests` is then empty): that is not "nothing flaked", and the board and `doctor` say so
 * rather than show an empty list.
 * Workers never file the tickets: the chairman's session files them from this list.
 */
export type FlakesView = Readonly<{ limit: number; days: number; tests: readonly FlakyTest[]; unreadable?: string }>;

/** What the log at a path holds: its flakes (none when there is no file yet), or why it cannot be read. A file that is there and cannot be read is not an empty log: nothing is written over it. */
export type FlakeRead = Readonly<{ flakes: readonly Flake[] }> | Readonly<{ unreadable: string }>;

/** The flakes the pool records and the board and `doctor` list. */
export type FlakeLog = Readonly<{ record: (found: readonly Flake[]) => void; view: () => FlakesView }>;

/** A test helper: runs `use` with the path of a log in a fresh state folder, and returns what `use` returns. */
export type StateUse<T> = (path: string) => T;

/** A case of unreadable log text: why it is unreadable, and the text that makes it so. */
export type UnreadableCase = [why: string, text: () => string];

/** The one field of a read that says the log could not be read, as a test casts it to. */
export type UnreadableOnly = { unreadable: string };
