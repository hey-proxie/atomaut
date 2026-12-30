/**
 * What a slot holder's shell is run with and what it exits: the priority of every suite, and the two codes that are not the command's.
 *
 * **EVERY SUITE RUNS AT `nice -n 15 ionice -c 3` (chairman, 2026-10-04T21:40Z)**, so the gate, the listener and the seats always win the CPU and the disk. Both values are named below and
 * nothing else in either repository spells them.
 */

/** `nice -n`: added to the caller's own niceness, so a suite is always at least this far behind the gate. */
export const NICE_LEVEL = 15;
/** `ionice -c`: 3 is the idle class, which gets the disk only when nobody else wants it. */
export const IONICE_CLASS = 3;
/** `flock`'s own exit code for "the lock is held" (`--conflict-exit-code`): a command that exits it is still told apart, because `held` is read from the command having started, not from this code. */
export const CONFLICT_EXIT = 200;
/** What the holder script exits when the lock file cannot be opened: a refusal, and not a held slot. */
export const REFUSED_EXIT = 201;
