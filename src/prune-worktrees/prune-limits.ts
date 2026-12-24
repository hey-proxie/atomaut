/**
 * The numbers that bound one prune run: the activity window, the release age of a closed row, the removals per run, the pause between two removals, and the open-PR listing limit.
 */
/** Ten minutes survives a stash-then-checkout gap and still sweeps a truly abandoned tree within an hour of prune runs. */
export const ACTIVITY_WINDOW_MS = 10 * 60 * 1000;

/**
 * #3850: HOW LONG A TREE WHOSE ROW HAS CLOSED MUST BE UNTOUCHED BEFORE ITS STAMP STOPS HOLDING IT. `heldByOwner` reads `.a11y-owner`,
 * a COPY of a claim nobody releases, so a tree whose row closed and whose session ended stayed HELD for ever: the 2026-10-06 run
 * refused 269 of 336 worktrees for that reason. The row's state is the fact and the stamp is the copy, so a CLOSED row plus this much
 * git quiet is "the session is gone". SIX HOURS IS A CHOICE, NOT A MEASUREMENT: it is longer than the ten-minute window that guards
 * a command (#220) and than the idle of a session between wakes that #2020 describes in hours, and short enough that a finished tree
 * does not stand through a working day of new claims. The row being closed, not the clock, is what makes a tree finished.
 */
export const CLOSED_ROW_RELEASE_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * #3850: THE MOST TREES ONE RUN REMOVES. Deleting a tree is a `node_modules` unlink, and 336 of them at once is the I/O burst that
 * helped hang the host on 2026-10-06 (#3846). A backlog drains over the hourly runs instead: 25 a run clears the 269 refused in
 * about eleven, and the unit runs niced.
 */
export const MAX_REMOVALS_PER_RUN = 25;

/**
 * #3850: the pause between two removals in one run, so the unlinks do not arrive back to back. SHORT ON PURPOSE: the unit's `Nice=19` and
 * `IOSchedulingClass=idle` are what keep a removal from competing with a session; this only stops twenty-five of them queueing as one burst.
 */
export const PAUSE_BETWEEN_REMOVALS_MS = 250;

/** How many open PRs one listing reads. A listing that fills the limit may be short, so it is refused rather than trusted. */
export const PULL_LIST_LIMIT = 1000;
