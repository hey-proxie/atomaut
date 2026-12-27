import type { standoffRun, trackerWith } from "../standoff/pool-standoff-fixture.ts";

/** A stand-off run whose card asks a decision, with the tracker that holds its ticket. */
export type AskedRun = Awaited<ReturnType<typeof standoffRun>> & Readonly<{ tracker: ReturnType<typeof trackerWith> }>;
