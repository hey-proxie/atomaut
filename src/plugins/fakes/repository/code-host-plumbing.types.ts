import type { CiRunRead, EvalPullRead, NamingCommit, PastPull } from "../../contracts/code-host-rows-plumbing.types.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakePlumbing = {
  /** When a release was published (epoch ms; `null` is a release that carries no date), by `repo@tag`; an `Error` is the read GitHub refuses. */
  releases: Map<string, number | null | Error>;
  /** The newest completed `ci.yml` run that gates `main`, by repository; `null` is a repository with none, an `Error` the read GitHub refuses. */
  ciRuns: Map<string, CiRunRead | null | Error>;
  /** A workflow run's log by run id; `""` is a run GitHub says has none (expired, or never kept), an `Error` the read GitHub refuses. */
  runLogs: Map<number, string | Error>;
  /** A pull request as the review eval reads it, by `repo#number`. */
  evalPulls: Map<string, EvalPullRead>;
  /** A pull request as the ticket eval captures it, by `repo#number`. */
  pastPulls: Map<string, PastPull>;
  /** The commits whose message holds a text, by `repo text`. */
  namingCommits: Map<string, NamingCommit[]>;
};
