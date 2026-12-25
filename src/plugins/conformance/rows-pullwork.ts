// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.types.ts";
import { expect } from "./suite.ts";
import { refused, withRunRows, doesThrow } from "./rows-support.ts";
import type { RowsPullwork } from "../contracts/code-host-rows-pullwork.types.ts";
import type { Conditional } from "./suite.types.ts";
import type { DeferredCallTable, Subject } from "./rows-support.types.ts";

/** The operations of this section, each a function of the rows. */
export const PULLWORK_OPERATIONS = [
  "pullWriteArguments", "armArgumentsAfterCreate", "labelArgumentsAfterCreate", "labelCreateArguments", "isLabelPresentForOpening", "pullHeadForOpening", "rowBodyForOpening", "branchHeadForOpening", "authoringLoginOf",
  "heldPullLabelsOf", "editHeldPullLabel", "autoMergeOfHeldPull", "autoMergeRequestOfHeldPull", "armHeldPull", "disarmHeldPull", "holdTargetRowOf", "openPullNumberOfBranch", "pullHeadRefsPageOf", "openPullsForSweep",
  "commentOnCheckoutPull", "closeCheckoutPull", "pullsListedForStop",
] as const satisfies readonly (keyof RowsPullwork & keyof CodeHostRows)[];

/** The checks of this section: a refused read throws or answers null, a refused write throws. Each is `withRunRows(...)` or `withRows(...)` of `rows-support.ts`. */
export const PULLWORK_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "a read the rows could not make for opening a pull request throws, never an empty answer": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const reads: DeferredCallTable = {
      isLabelPresentForOpening: () => rows.isLabelPresentForOpening({ name: "x", repo: repository, run: refused }), pullHeadForOpening: () => rows.pullHeadForOpening({ repo: repository, number: "1", run: refused }),
      rowBodyForOpening: () => rows.rowBodyForOpening({ repo: repository, number: 1, run: refused }),
      branchHeadForOpening: () => rows.branchHeadForOpening({ repo: repository, branch: "b", run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: "could not ask" is never "absent" or an empty answer`);
    const login = rows.authoringLoginOf({ run: refused });
    expect("failures" in login && login.failures.length > 0, "a login that no read could say must answer why, never a login");
  }),
  "a read the rows could not make for a hold answers null, never nobody holds it": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    expect(rows.heldPullLabelsOf({ repo: repository, number: 1, run: refused }) === null, "the labels of a pull request that could not be read must be null: an empty list is the answer that hands out a hold");
    expect(rows.autoMergeOfHeldPull({ repo: repository, number: 1, run: refused }) === null && rows.holdTargetRowOf({ repo: repository, number: 1, run: refused }) === null, "an auto-merge request or a row that could not be read must be null");
    expect(doesThrow(() => rows.autoMergeRequestOfHeldPull({ number: 1, repo: repository, run: refused })), "the auto-merge request read back after a disarm must throw when it cannot be read: unverified is not disarmed");
  }),
  "a read the rows could not make for the branch tools and the Stop hook throws, never an empty listing": withRunRows("no refused read is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const reads: DeferredCallTable = {
      openPullNumberOfBranch: () => rows.openPullNumberOfBranch({ repo: repository, branch: "b", run: refused }), pullHeadRefsPageOf: () => rows.pullHeadRefsPageOf({ repo: repository, page: 1, pageSize: 100, run: refused }),
      openPullsForSweep: () => rows.openPullsForSweep({ limit: 400, run: refused }), pullsListedForStop: () => rows.pullsListedForStop({ repo: repository, limit: 100, run: refused }),
    };
    for (const [name, read] of Object.entries(reads)) expect(doesThrow(read), `${name} must throw when the read is refused: a listing that could not be made is never an empty one`);
  }),
  "a write the rows could not make for a hold, the sweep and the daily post throws, so no caller reads it as done": withRunRows("no refused write is asked", ({ rows, probe }) => {
    const { repository: repository } = probe;
    const writes: DeferredCallTable = {
      editHeldPullLabel: () => rows.editHeldPullLabel({ repo: repository, number: 1, label: "x", how: "add", run: refused }), armHeldPull: () => rows.armHeldPull({ number: 1, repo: repository, run: refused }),
      disarmHeldPull: () => rows.disarmHeldPull({ number: 1, repo: repository, run: refused }), commentOnCheckoutPull: () => rows.commentOnCheckoutPull({ number: 1, body: "b", run: refused }),
      closeCheckoutPull: () => rows.closeCheckoutPull({ number: 1, run: refused }),
    };
    for (const [name, write] of Object.entries(writes)) expect(doesThrow(write), `${name} must throw when the write is refused`);
  }),
};
