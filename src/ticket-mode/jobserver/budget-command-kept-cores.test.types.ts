import type { command } from "./budget-command.test.support.ts";

/** The made board and command of one test. */
export type Made = Awaited<ReturnType<typeof command>>;

/** What a test does while the command of a `budget run` runs. */
export type While = (made: Made) => Promise<void> | void;
