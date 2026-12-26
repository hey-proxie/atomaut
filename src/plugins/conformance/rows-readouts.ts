// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import type { RowsReadouts } from "../contracts/code-host-rows-readouts.types.ts";
import { expect } from "./suite.ts";
import type { Conditional } from "./suite.types.ts";
import { refused, doesThrow, withRunRows } from "./rows-support.ts";
import type { DeferredCallTable, Subject } from "./rows-support.types.ts";
import type { Repository } from "./rows-readouts.types.ts";

/** The operations of this section, each a function of the rows. */
export const READOUTS_OPERATIONS = [
  "treeFilesOf", "workflowDefinitionOf", "rawFileTextOf", "scheduledRunsOf", "reportCommentBodiesOf", "publishedReleasesOf", "pathCommitsPageOf", "commitFilesOf", "commitPullsOf",
  "pullDepthFactsOf", "pullFilenamesPageOf", "restRowBodyOf", "commitAssociatedPullsOf", "pullFilenamesOf", "openPullHeadRefsOf", "issueProjectionOf", "rowTimelineEventsOf", "conditionalProbeOf",
] as const satisfies readonly (keyof RowsReadouts & keyof CodeHostRows)[];


function refusedReadoutFileAndCommitReads(rows: CodeHostRows, repository: Repository): DeferredCallTable {
  return {
    treeFilesOf: () => rows.treeFilesOf({ repo: repository, run: refused }), workflowDefinitionOf: () => rows.workflowDefinitionOf({ repo: repository, workflow: "w.yml", run: refused }),
    rawFileTextOf: () => rows.rawFileTextOf({ repo: repository, path: "p", run: refused }), scheduledRunsOf: () => rows.scheduledRunsOf({ repo: repository, workflow: "w.yml", perPage: 10, run: refused }),
    reportCommentBodiesOf: () => rows.reportCommentBodiesOf({ repo: repository, issue: 1, perPage: 10, since: null, run: refused }), publishedReleasesOf: () => rows.publishedReleasesOf({ repo: repository, window: 10, run: refused }),
    pathCommitsPageOf: () => rows.pathCommitsPageOf({ repo: repository, path: "src/", page: 1, perPage: 10, since: null, run: refused }), commitFilesOf: () => rows.commitFilesOf({ repo: repository, sha: "a", run: refused }),
    commitPullsOf: () => rows.commitPullsOf({ repo: repository, sha: "a", run: refused }),
  };
}

function refusedReadoutPullReads(rows: CodeHostRows, repository: Repository): DeferredCallTable {
  return {
    pullDepthFactsOf: () => rows.pullDepthFactsOf({ repo: repository, number: 1, run: refused }),
    pullFilenamesPageOf: () => rows.pullFilenamesPageOf({ repo: repository, number: 1, perPage: 10, run: refused }), restRowBodyOf: () => rows.restRowBodyOf({ repo: repository, number: 1, run: refused }),
    commitAssociatedPullsOf: () => rows.commitAssociatedPullsOf({ repo: repository, sha: "a", run: refused }), pullFilenamesOf: () => rows.pullFilenamesOf({ repo: repository, number: 1, run: refused }),
    openPullHeadRefsOf: () => rows.openPullHeadRefsOf({ repo: repository, run: refused }), issueProjectionOf: () => rows.issueProjectionOf({ repo: repository, run: refused }),
    rowTimelineEventsOf: () => rows.rowTimelineEventsOf({ repo: repository, number: 1, run: refused }),
  };
}

/** The checks of this section: a refused read throws or answers null, a refused write throws. Each is `withRunRows(...)` or `withRows(...)` of `rows-support.ts`. */
export const READOUTS_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the read-only reporters throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const reads = { ...refusedReadoutFileAndCommitReads(rows, repository), ...refusedReadoutPullReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
};
