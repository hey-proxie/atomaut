// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import type { RowsPlumbing } from "../contracts/code-host-rows-plumbing.types.ts";
import { doesThrow, refused, withRows, withRunRows } from "./rows-support.ts";
import type { DeferredCallTable, Subject } from "./rows-support.types.ts";
import { expect } from "./suite.ts";
import type { Conditional } from "./suite.types.ts";

/** The operations of this section, each a function of the rows. */
export const PLUMBING_OPERATIONS = ["releasePublishedAtOf", "gatingCiRunOf", "ciRunLogOf", "restLabelNamesOf", "graphqlPoolProbeArgs", "answeringRunnerWith", "pullForReviewEvalOf", "rowForReviewEvalOf", "pastPullOf", "commitsNamingOf"] as const satisfies readonly (keyof RowsPlumbing & keyof CodeHostRows)[];

/** The checks of this section: a refused read throws or answers null, a refused write throws. Each is `withRunRows(...)` or `withRows(...)` of `rows-support.ts`. */
export const PLUMBING_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for the tool-version agreement, the host check and the review eval throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const reads: DeferredCallTable = {
      releasePublishedAtOf: () => rows.releasePublishedAtOf({ repo: repository, tag: "v1.0.0", run: refused }), gatingCiRunOf: () => rows.gatingCiRunOf({ repo: repository, run: refused }),
      ciRunLogOf: () => rows.ciRunLogOf({ repo: repository, id: 1, run: refused }), restLabelNamesOf: () => rows.restLabelNamesOf({ repo: repository, number: 1, run: refused }),
      pullForReviewEvalOf: () => rows.pullForReviewEvalOf({ repo: repository, number: 1, run: refused }), rowForReviewEvalOf: () => rows.rowForReviewEvalOf({ repo: repository, number: 1, run: refused }),
      pastPullOf: () => rows.pastPullOf({ repo: repository, number: 1, run: refused }), commitsNamingOf: () => rows.commitsNamingOf({ repo: repository, text: "A-1", run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "the GraphQL pool's probe is a list of arguments the caller sends through a runner of its own": withRows("the pool's probe is not asked", ({ rows }) => {
    const probe = rows.graphqlPoolProbeArgs();
    expect(Array.isArray(probe) && probe.length > 0 && probe.every((argument) => typeof argument === "string"), "graphqlPoolProbeArgs must be a list of arguments");
    expect(probe.join(" ") !== rows.corePoolProbe.join(" "), "graphqlPoolProbeArgs must be told from the core pool's probe: they read two pools");
  }),
};
