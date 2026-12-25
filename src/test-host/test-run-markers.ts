/**
 * What a test run's `gh` guard (`test-run-gh.ts`) leaves in the environment, which also marks a process as a test run's (HEY-373). A file of their own, so that the modules a run ships can read them without
 * the guard's own code, whose credential variables would make everything that imports it read as needing a token.
 */

/** The variable that names the guard's directory: it holds the shim (`gh`), the ledger and the empty config directory. The shim's directory is first on `PATH` while this names it. */
export const TEST_GH_GUARD_ENV = "ATOMAUT_TEST_GH_GUARD";

/** What the name of the guard's directory begins with: a child handed only the `PATH` of a run still shows it is one. */
export const GH_GUARD_DIR_PREFIX = "agent-org-test-gh-";
