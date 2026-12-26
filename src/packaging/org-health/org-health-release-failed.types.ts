import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** One `release.yml` run, as the code host lists it. */
export type ReleaseRun = { id: number; event: string; status: string; conclusion: string | null; sha: string; createdAt: string; updatedAt: string; url: string };

/** The options of a release run a test builds: its id, event, conclusion and time. */
export interface ReleaseRunOptions {
  id: number;
  event: string;
  conclusion: string | null;
  at: string;
  status?: string;
}

/** One job of a release run: its name, its conclusion and, for a failed one, the steps that failed. */
export interface ReleaseJob {
  name: string;
  conclusion: string | null;
  failedSteps?: string[];
}

/** What the fake code host holds for a test: the runs, the jobs of each run keyed by run id, and the `.changeset/` files. */
export interface ReleaseWorldOptions {
  runs?: ReleaseRun[];
  jobs?: Record<number, ReleaseJob[]>;
  changesets?: string[];
}

/** The fake code host's rows world, as the tests write into it. */
export type ReleaseRowsWorld = ReturnType<typeof createFakeCodeHost>["rowsWorld"];

/** The watched host, whose fake world the tests reach through its rows world. */
export interface WatchedHostWorld {
  rowsWorld: ReleaseRowsWorld;
}

/** Reads the release runs, or stands in for a reader that is not asked. */
export type ReleaseRunsReader = () => unknown;

/** An order whose signal is known, so a test can pick out its own. */
export interface SignalOrder {
  subject: string;
}
