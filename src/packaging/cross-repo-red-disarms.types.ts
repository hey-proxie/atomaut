// eslint-disable-line unicorn/name-replacements -- the file name matches its test file, whose name is the path the acceptance records name, so it stays
/** The state a pull request starts from in the disarm test: whether auto-merge is armed, whether it is queued, and whether it is merged. */
export type PullSeat = { armed: boolean; queued: boolean; merged: boolean };

/** The switches the disarm test drives a pull request with. */
export type DriveOptions = { disableIgnored?: boolean; dequeueRefused?: boolean; body?: string; seeded?: string[]; mergesBeforeTheDisarmReads?: boolean };
