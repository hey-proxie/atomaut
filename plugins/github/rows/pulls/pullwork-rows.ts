/** Each operation THROWS when `gh` refuses: what a caller does with a refusal stays in core. */
import { closeCheckoutPull, commentOnCheckoutPull, openPullNumberOfBranch, openPullsForSweep, pullHeadRefsPageOf, pullsListedForStop } from "../branch-sweep-calls.ts";
import { autoMergeOfHeldPull, autoMergeRequestOfHeldPull, disarmHeldPull, editHeldPullLabel, armHeldPull, heldPullLabelsOf, holdTargetRowOf } from "./pr-hold-calls.ts";
import { armArgumentsAfterCreate, authoringLoginOf, branchHeadForOpening, labelArgumentsAfterCreate, labelCreateArguments, isLabelPresentForOpening, pullHeadForOpening, pullWriteArguments, rowBodyForOpening } from "./pr-open-calls.ts";
import type { RowsHelpersOf, RowsRunners } from "../index.types.ts";
import type { PullworkRows } from "./pullwork-rows.types.ts";

export function pullworkRowsOf(_runners: RowsRunners, _helpers: RowsHelpersOf): PullworkRows {

  return {
    pullWriteArguments, armArgumentsAfterCreate, labelArgumentsAfterCreate, labelCreateArguments,
    isLabelPresentForOpening, pullHeadForOpening, rowBodyForOpening, branchHeadForOpening, authoringLoginOf,
    heldPullLabelsOf, editHeldPullLabel, autoMergeOfHeldPull, autoMergeRequestOfHeldPull, armHeldPull, disarmHeldPull, holdTargetRowOf,
    openPullNumberOfBranch, pullHeadRefsPageOf, openPullsForSweep, commentOnCheckoutPull, closeCheckoutPull, pullsListedForStop,
  };
}
