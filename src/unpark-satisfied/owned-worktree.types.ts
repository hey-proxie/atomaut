/** The fixture of a promotion test: the root it is built in, the primary checkout, and the directory holding the fake `gh`. */
export type WorktreeFixture = { root: string; primary: string; fakeBin: string; };

/** The fixture a promotion runs from: its primary checkout and the directory holding the fake `gh`. */
export type PromotionFixture = { primary: string; fakeBin: string; };

/** The body of a test that runs against a fresh fixture. */
export type WorktreeFixtureBody = (fx: WorktreeFixture) => void;

/** The seams of a promotion: `worktree` returns the tick's owned worktree. */
export type PromotionSeams = { worktree?: () => any; };

/** A tick's refusal to act, with the reason it gave. */
export type TickRefusal = { refusal: string };

/** What the process had before a promotion redirected it: its directory, its PATH and its stderr writer. */
export type ProcessRedirect = { cwd: string; path: string | undefined; write: typeof process.stderr.write; };
