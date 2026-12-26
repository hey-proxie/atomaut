import type { liveRuns } from "./allowance-fixture.ts";

export type Runs = Awaited<ReturnType<typeof liveRuns>>;
