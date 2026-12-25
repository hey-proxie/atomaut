import type { refusedFile, standoffRun } from "./pool-standoff-fixture.ts";

/** The verdict word a refused re-review file says: the reviewer's words for not convinced, or convinced. */
export type RefusalWord = Parameters<typeof refusedFile>[0];

/** The options a stand-off run of the rebase tests is made with. */
export type RebaseRunOptions = NonNullable<Parameters<typeof standoffRun>[0]>;
