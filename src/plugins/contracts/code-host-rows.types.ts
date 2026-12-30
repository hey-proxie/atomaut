/** Types of code-host-rows: the operations a code host's row mode serves, as the contract names them. */

import type { RowsApprovalReads } from "./code-host-rows/approval-reads.types.ts";
import type { RowsCiRuns } from "./code-host-rows/ci-runs.types.ts";
import type { RowsIncidents } from "./code-host-rows/incidents.types.ts";
import type { RowsMergeGuardReads } from "./code-host-rows/merge-guard-reads.types.ts";
import type { RowsMergeQueue } from "./code-host-rows/merge-queue.types.ts";
import type { RowsPullTextReads } from "./code-host-rows/pull-text-reads.types.ts";
import type { GithubAdapterOptions, GithubTicketAdapter, RowsRun } from "./code-host-rows/record-shapes.types.ts";
import type { RowsRefusableReads } from "./code-host-rows/refusable-reads.types.ts";
import type { RowsReleaseReads } from "./code-host-rows/release-and-window-reads.types.ts";
import type { RowsRowFacts } from "./code-host-rows/row-and-pull-facts.types.ts";
import type { RowsRowFiling } from "./code-host-rows/row-filing.types.ts";
import type { RowsRowWrites } from "./code-host-rows/row-writes-and-pull-reads.types.ts";
import type { RowsRunnersAsync } from "./code-host-rows/runners-and-async-row-reads.types.ts";
import type { RowsWindowReads } from "./code-host-rows/window-reads.types.ts";
import type { RowsAudit } from "./code-host-rows-audit.types.ts";
import type { RowsClasses } from "./code-host-rows-classes.types.ts";
import type { RowsClosing } from "./code-host-rows-closing.types.ts";
import type { RowsPlumbing } from "./code-host-rows-plumbing.types.ts";
import type { RowsPullwork } from "./code-host-rows-pullwork.types.ts";
import type { RowsQueue } from "./code-host-rows-queue.types.ts";
import type { RowsReadouts } from "./code-host-rows-readouts.types.ts";

/**
 * Row mode's GitHub operations (contract 1.7). Each is the function `src/ticket-port/<file>.ts` held, with its file named in its comment; `src/ticket-port/` keeps a delegating copy of each so a caller's import
 * does not change, and the delegates call the activated code host's `rows`.
 * A plugin serves one concern, so row mode is an optional group of the code host contract rather than a second plugin: a code host without it serves ticket mode only.
 * A read that failed throws, or answers `null` where its name says so, never an empty list, which would read as nothing being there.
 */
export interface CodeHostRows extends RowsPullwork, RowsAudit, RowsClosing, RowsClasses, RowsQueue, RowsReadouts,
  RowsPlumbing, RowsMergeGuardReads, RowsRowWrites, RowsRowFacts, RowsRunnersAsync, RowsReleaseReads,
  RowsApprovalReads, RowsRowFiling, RowsCiRuns, RowsIncidents, RowsPullTextReads, RowsMergeQueue,
  RowsRefusableReads, RowsWindowReads {
  /**
   * How the operations act. `through-run`: on the `run` their caller hands them, which carries the caller's policy (the GitHub plugin's, until the callers move into it). `on-its-own-state`: on
   * the host's own state, ignoring `run`, which is what a fake does. The contract suite asks a refused `run` of the first and has nothing to refuse in the second.
   */
  readonly acts: "through-run" | "on-its-own-state";
  /** The kind of tracker the adapter's items belong to: `ItemRef.tracker`. */
  readonly tracker: string;
  /** How many rows a connection page holds, which a caller sizing a window by pages needs. */
  readonly sincePageSize: number;
  /** How many project items a page of an issue's board membership holds. */
  readonly projectItemsPage: number;
  /** The query the adapter's open-items read sends, for a test that holds it to GitHub's GraphQL pool. */
  readonly openItemsQuery: string;
  /** The core pool's probe, as arguments: `gh api user -i`. */
  readonly corePoolProbe: readonly string[];

  /** The GitHub adapter of the ticket port (`github-adapter.ts`): the four operations ADR 0046 rules, the bulk open-items read and the blocker edge.
   * @param options the adapter's `gh` runner, the repository it reads, and its optional settings
   */
  ticketAdapter(options: GithubAdapterOptions): GithubTicketAdapter;

  /**
   * THE PLUGIN'S OWN `gh`, for the callers of the rows that have not moved yet and hold no `run` of their own (the merge guard's `lookups.gh`, which row claims and sweeps import, and the verdicts the arming
   * path hands one). TRANSITIONAL: it goes with the last of them, in the last step of A11-160. A fake has no `gh`, and its `ownRun` throws.
   */
  readonly ownRun: RowsRun;
}
