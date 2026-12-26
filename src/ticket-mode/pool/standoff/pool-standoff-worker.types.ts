import type { standoffRun } from "./pool-standoff-fixture.ts";

/** A stand-off run, as the fixture builds it. */
export type StandoffRun = Awaited<ReturnType<typeof standoffRun>>;

/** Whether the worker's round starts, as the test asks for it. */
export type WorkerRoundOptions = { start?: boolean };

/** The record of a stand-off round's start: the pull request's head and a digest of its description, by pull request URL. */
export type StandoffRoundRecord = Record<string, { head: string; body: string }>;
