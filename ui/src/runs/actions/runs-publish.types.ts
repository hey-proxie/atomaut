import type { selectRuns } from "../../../test/publish/publish-stand.ts";

/** The publish run a test sets on the queue: its ticked keys and its phase. */
export type PublishRun = { keys: readonly string[]; phase: string };

/** The page's moment in a publish test: the runs drawn, and the publish run under way, if any. */
export type PublishNow = { runs: ReturnType<typeof selectRuns>; publish: PublishRun | undefined };
