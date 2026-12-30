/** What a refused run must do to the reads and writes of arming, the merge guard and the queue. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { doesThrow, refused, withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsCall } from "../rows-checks.types.ts";

export const ARMING_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for arming, the merge guard and the queue throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const reads = { ...armingReads(rows, repository), ...mergeGuardReads(rows, repository) };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a read that could not be made is never an empty answer`);
  }),
  "a write the rows could not make for arming, the merge and the queue throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository } = probe;
    const writes: Record<string, RowsCall> = {
      commentOnPull: () => rows.commentOnPull({ repo: repository, number: 1, body: "b", run: refused }), addLabelsToPull: () => rows.addLabelsToPull({ repo: repository, number: "1", labels: ["x"], run: refused }),
      armPullAuto: () => rows.armPullAuto({ repo: repository, number: 1, run: refused }), jumpToFront: () => rows.jumpToFront({ id: "x", headOid: "a".repeat(40), run: refused }), mergeQueuedPull: () => rows.mergeQueuedPull({ number: 1, run: refused }),
      deleteBranchOf: () => rows.deleteBranchOf({ repo: repository, branch: "b", run: refused }), armMergeOf: () => rows.armMergeOf({ repo: repository, number: "1", run: refused }, { sleep: () => undefined, attempts: 1, error: () => undefined }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused${name === "armMergeOf" ? " and nothing explains the refusal (not settled, not armed meanwhile)" : ""}`);
  }),
};

function armingReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    armedNodeOf: () => rows.armedNodeOf({ number: 1, repo: repository, run: refused }), armedReasonOf: () => rows.armedReasonOf({ repo: repository, number: "1", run: refused }), readQueueEjection: () => rows.readQueueEjection({ number: 1, repo: repository, run: refused }),
    openBlockersOfRow: () => rows.openBlockersOfRow({ repo: repository, number: 1, run: refused }), labelsOfRow: () => rows.labelsOfRow({ repo: repository, number: 1, run: refused }), readPullComments: () => rows.readPullComments({ repo: repository, number: 1, run: refused }),
    readPullForArming: () => rows.readPullForArming({ repo: repository, number: "1", run: refused }), pullStateOf: () => rows.pullStateOf({ repo: repository, number: "1", run: refused }), trunkRunsPage: () => rows.trunkRunsPage({ repo: repository, workflow: "ci.yml", page: 1, perPage: 10, run: refused }),
    readQueueSeat: () => rows.readQueueSeat({ repo: repository, number: "1", run: refused }), readOpenPullNodes: () => rows.readOpenPullNodes({ repo: repository, run: refused }), isMergedPull: () => rows.isMergedPull({ repo: repository, number: "1", run: refused }),
  };
}

function mergeGuardReads(rows: CodeHostRows, repository: string): Record<string, RowsCall> {
  return {
    isArmedPull: () => rows.isArmedPull({ repo: repository, number: "1", run: refused }), readSweepFacts: () => rows.readSweepFacts({ repo: repository, number: "1", run: refused }), readOutsideArmListed: () => rows.readOutsideArmListed({ repo: repository, limit: 10, run: refused }),
    requiredContextsOf: () => rows.requiredContextsOf({ repo: repository, run: refused }), checkRunsOfCommit: () => rows.checkRunsOfCommit({ repo: repository, sha: "a".repeat(40), run: refused }), mainTipDateOf: () => rows.mainTipDateOf({ repo: repository, run: refused }),
    behindByOf: () => rows.behindByOf({ repo: repository, head: "a".repeat(40), run: refused }), closingIssuesOf: () => rows.closingIssuesOf({ repo: repository, number: 1, run: refused }), recentClosesPrsOf: () => rows.recentClosesPrsOf({ repo: repository, run: refused }),
    pullForGuard: () => rows.pullForGuard({ repo: repository, number: 1, run: refused }), pullForCiGate: () => rows.pullForCiGate({ repo: repository, number: 1, run: refused }), pullOutcomeOf: () => rows.pullOutcomeOf({ repo: repository, number: 1, run: refused }),
    openPullsOfBranch: () => rows.openPullsOfBranch({ repo: repository, branch: "b", run: refused }), openPullsForQueue: () => rows.openPullsForQueue({ run: refused }), compareWithMain: () => rows.compareWithMain({ repo: repository, branch: "b", run: refused }),
  };
}
