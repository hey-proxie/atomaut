import type { standoffRun } from "./pool-standoff-fixture.ts";

/** A run of a stand-off test: what the fixture builds, with its fixture and its pull request. */
export type Run = Awaited<ReturnType<typeof standoffRun>>;

/** A pull request and the head it is read at, as a verdict file names them. */
export type VerdictRef = { pr: string; head: string };
