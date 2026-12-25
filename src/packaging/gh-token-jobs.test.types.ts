/** One CI job of a ci.yml: its name, the test globs it runs, and whether it declares GH_TOKEN. */
export type Job = { name: string; globs: string[]; hasToken: boolean };

/** The assertions of one fixture case, given the fixture project's root directory. */
export type FixtureCheck = (root: string) => void;
