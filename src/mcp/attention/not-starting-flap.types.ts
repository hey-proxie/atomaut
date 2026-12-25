import type { healthOf } from "../board-cases.test.support.ts";

/** What `healthOf` takes: the fields of a board health read that a test sets. */
export type Runs = Parameters<typeof healthOf>[0];
