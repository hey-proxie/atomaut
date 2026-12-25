/**
 * TEST SUPPORT: a runner that starts no program. It records what was asked, fails the commands a test names with an exit status, and prints the rest.
 */
export type Fake = { prints?: (command: string) => string | undefined; fails?: (command: string) => number | undefined; };

/** Where a git command runs. */
export type GitRunOptions = { cwd: string; };
