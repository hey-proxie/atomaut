// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { RowsReadouts } from "../contracts/code-host-rows-readouts.ts";
import { type Conditional, expect } from "./suite.ts";
import { refused, throws, withRunRows, type Subject } from "./rows-support.ts";

/** The operations of this section, each a function of the rows. */
export const READOUTS_OPERATIONS = [
  "treeFilesOf", "workflowDefinitionOf", "rawFileTextOf", "scheduledRunsOf", "reportCommentBodiesOf", "publishedReleasesOf", "pathCommitsPageOf", "commitFilesOf", "commitPullsOf",
  "pullDepthFactsOf", "pullFilenamesPageOf", "restRowBodyOf", "commitAssociatedPullsOf", "pullFilenamesOf", "openPullHeadRefsOf", "issueProjectionOf", "rowTimelineEventsOf", "conditionalProbeOf",
] as const satisfies readonly (keyof RowsReadouts & keyof CodeHostRows)[];

type Repo = Subject["probe"]["repository"];

function refusedReadoutFileAndCommitReads(rows: CodeHostRows, repo: Repo): Record<string, () => unknown> {
  return {
    treeFilesOf: () => rows.treeFilesOf({ repo, run: refused }), workflowDefinitionOf: () => rows.workflowDefinitionOf({ repo, workflow: "w.yml", run: refused }),
    rawFileTextOf: () => rows.rawFileTextOf({ repo, path: "p", run: refused }), scheduledRunsOf: () => rows.scheduledRunsOf({ repo, workflow: "w.yml", perPage: 10, run: refused }),
    reportCommentBodiesOf: () => rows.reportCommentBodiesOf({ repo, issue: 1, perPage: 10, since: null, run: refused }), publishedReleasesOf: () => rows.publishedReleasesOf({ repo, window: 10, run: refused }),
    pathCommitsPageOf: () => rows.pathCommitsPageOf({ repo, path: "src/", page: 1, perPage: 10, since: null, run: refused }), commitFilesOf: () => rows.commitFilesOf({ repo, sha: "a", run: refused }),
    commitPullsOf: () => rows.commitPullsOf({ repo, sha: "a", run: refused }),
  };
}

function refusedReadoutPullReads(rows: CodeHostRows, repo: Repo): Record<string, () => unknown> {
  return {
    pullDepthFactsOf: () => rows.pullDepthFactsOf({ repo, number: 1, run: refused }),
    pullFilenamesPageOf: () => rows.pullFilenamesPageOf({ repo, number: 1, perPage: 10, run: refused }), restRowBodyOf: () => rows.restRowBodyOf({ repo, number: 1, run: refused }),
    commitAssociatedPullsOf: () => rows.commitAssociatedPullsOf({ repo, sha: "a", run: refused }), pullFilenamesOf: () => rows.pullFilenamesOf({ repo, number: 1, run: refused }),
    openPullHeadRefsOf: () => rows.openPullHeadRefsOf({ repo, run: refused }), issueProjectionOf: () => rows.issueProjectionOf({ repo, run: refused }),
    rowTimelineEventsOf: () => rows.rowTimelineEventsOf({ repo, number: 1, run: refused }),
  };
}

/** The checks of this section: a refused read throws or answers null, a refused write throws. Each is `withRunRows(...)` or `withRows(...)` of `rows-support.ts`. */
export const READOUTS_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the read-only reporters throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repo } = probe;
    const reads = { ...refusedReadoutFileAndCommitReads(rows, repo), ...refusedReadoutPullReads(rows, repo) };
    for (const [name, read] of Object.entries(reads)) expect(throws(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
};
