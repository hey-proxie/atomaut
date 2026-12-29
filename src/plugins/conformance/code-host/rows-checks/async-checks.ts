/** That an async read or write of the rows rejects when its run is refused. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import { withRunRows } from "../../rows-support.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import type { RowsAsyncCall } from "../rows-checks.types.ts";

export const ASYNC_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "an async read or write the rows could not make rejects, so no caller reads it as done": withRunRows("no refused run is asked", async ({ rows, probe }) => {
    await expectRefusedAsyncCallsReject(rows, probe.repository);
    const removal = () => rows.removeLabelAsync({ repo: probe.repository, number: 1, label: "x", run: () => Promise.reject(Object.assign(new Error("Command failed"), { stderr: "gh: Label does not exist (HTTP 404)" })) });
    expect(!(await isRejected(removal)), "removeLabelAsync must resolve when the label is already absent, and only then");
  }),
};

/** A refused read that answers a rejected promise. */
const refusedAsync = (): Promise<string> => Promise.reject(new Error("refused"));

/**
 * That each async operation of the rows rejects when its run is refused: a call that could not be made is never done.
 * @param rows the rows under test
 * @param repository the repository the refused runs are asked about
 */
async function expectRefusedAsyncCallsReject(rows: CodeHostRows, repository: string): Promise<void> {
  const asks = Object.entries(refusedAsyncAsks(rows, repository));
  for (const [name, ask] of asks) {
    expect(await isRejected(ask), `${name} must reject when the run is refused: a call that could not be made is never done`);
  }
}

function refusedAsyncAsks(rows: CodeHostRows, repository: string): Record<string, RowsAsyncCall> {
  return {
    readRowAsync: () => rows.readRowAsync({ repo: repository, number: 1, run: refusedAsync }), commentOnRowAsync: () => rows.commentOnRowAsync({ repo: repository, number: 1, body: "b", run: refusedAsync }),
    removeLabelAsync: () => rows.removeLabelAsync({ repo: repository, number: 1, label: "x", run: refusedAsync }), addLabelAsync: () => rows.addLabelAsync({ repo: repository, number: 1, label: "x", run: refusedAsync }),
    issueCommentsAsync: () => rows.issueCommentsAsync({ repo: repository, number: 1, run: refusedAsync }), openPullChecksAsync: () => rows.openPullChecksAsync({ repo: repository, limit: 10, run: refusedAsync }),
    restGetAsync: () => rows.restGetAsync({ path: `repos/${repository}/issues/1`, run: refusedAsync }), pullReviewDecisionAsync: () => rows.pullReviewDecisionAsync({ repo: repository, number: 1, run: refusedAsync }),
    readRowsSinceAsync: () => rows.readRowsSinceAsync({ ask: { kind: "issues", states: ["OPEN"], orderBy: "CREATED_AT", repo: repository, select: "number", newest: 1 }, run: refusedAsync }),
  };
}

/** Whether `call` rejects: an operation that throws before it answers a promise is a rejection too. */
async function isRejected(call: RowsAsyncCall): Promise<boolean> {
  try {
    await call();
    return false;
  } catch {
    return true;
  }
}
