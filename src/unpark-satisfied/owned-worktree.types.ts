/** The fixture of a promotion test: the root it is built in, the primary checkout, and the directory holding the fake `gh`. */
export type WorktreeFixture = { root: string; primary: string; fakeBin: string; };

/** The body of a test that runs against a fresh fixture. */
export type WorktreeFixtureBody = (fx: WorktreeFixture) => void;
