import type { lookupOtherHeldIssues } from "../../row-claim/own-pr-health-rule.ts";
import type { readClaimedRows } from "../../ticket-port/rows-by-label.ts";
import type { SpareWorktree } from "../merge-queue-wait/spare-instances.types.ts";
import type { SpareInstance } from "../exit-and-limits.types.ts";
import type { SpareCycle } from "../fyi-delivery-and-limits.types.ts";
import type { sparePathsFrom } from "../session-endings.ts";
import type { CommandRunner, LiveAgent } from "../index.types.ts";
import type { heldRowsReadOncePerTick } from "./spare-teardown.ts";

/** An agent the teardown reads: its label and status, and whether it has no pane. */
export type TeardownAgent = LiveAgent & { paneless?: boolean };

/** A line of teardown output: where a line about the teardown is said. */
export type LineSink = (line: string) => void;

/** The facts `endFinishedSpares` reads through, each injected: `heldRows` and `rowState` answer `null` when GitHub cannot be asked, and `rowState` takes the role too. */
export type TeardownDependencies = { spares: string[], registry: Record<string, SpareInstance>, now: number, run: (arguments_: string[]) => string, heldRows: (role: string) => number[] | null,
  rowState: (row: number, role: string) => string | null, worktrees: (role: string, rows: number[]) => SpareWorktree[], record: (cycle: SpareCycle) => void, warn: (line: string) => void,
  unreadBecause?: (role: string) => string | null, };

/** What one read of a tracker's rows gave: the rows, or the failure that stopped the read. */
export type RowsOutcome = { rows: ReturnType<typeof readClaimedRows> } | { failed: unknown };

/** The options of `heldRowsOfSpare`: the reader of the held rows, and the runner it is handed. */
export type HeldRowsOfSpareOptions = { read?: typeof lookupOtherHeldIssues; gh?: CommandRunner };

/** The input of `teardownDependenciesOf`: the teardown's agents, paths, writers and per-tick readings. */
export type TeardownDependenciesInput = { agents: TeardownAgent[]; paths: ReturnType<typeof sparePathsFrom>; say: LineSink; unread: Map<string, string>; held: ReturnType<typeof heldRowsReadOncePerTick> };

/** The input of `heldRowReadersOf`: the causes of unread rows, and the per-tick reader. */
export type HeldRowReadersInput = { unread: Map<string, string>; held: ReturnType<typeof heldRowsReadOncePerTick> };

/** The input of `teardownWritersOf`: the spare ledgers and the line sink. */
export type TeardownWritersInput = { paths: ReturnType<typeof sparePathsFrom>; say: LineSink };

/** The input of `runTeardown`: the agents, the delivery ledger and the line sink. */
export type RunTeardownInput = { agents: TeardownAgent[]; ledgerPath: string; say: LineSink };

/** The input of `unansweredCause`: the spare, its tracker, the causes so far and the rows read. */
export type UnansweredCauseInput = { role: string; repo: string | undefined; causes: Map<string, string>; rows: number[] | null };

/** The input of `recordingRun`: the runner, the spare, its tracker and the causes. */
export type RecordingRunInput = { gh: CommandRunner; role: string; repo: string | undefined; causes: Map<string, string> };

/** The input of `readHeldRowsOf`: the spare, its tracker, the causes, the reader and the runner. */
export type ReadHeldRowsInput = { role: string; repo: string | undefined; causes: Map<string, string>; read: typeof lookupOtherHeldIssues; run: CommandRunner };

/** What `endFinishedSpares` gives back: the endings written, and the registry without the ended instances. */
export type EndedSpares = { ended: SpareCycle[]; registry: Record<string, SpareInstance> };

/** An instance that was ended, with the cycle line written for it. */
export type EndedRole = { role: string; cycle: SpareCycle };

/** The input of `endRunningSpares`: the agents, the teardown's facts and the registry copy. */
export type EndRunningInput = { agents: TeardownAgent[]; dependencies: TeardownDependencies; registry: Record<string, SpareInstance> };

/** The input of `endSpareIfFinished`: one spare, with the agents, the registry copy and the facts. */
export type EndSpareInput = { role: string; agents: TeardownAgent[]; registry: Record<string, SpareInstance>; dependencies: TeardownDependencies };

/** The input of the held-row warning: the spare and the facts. */
export type HeldRowsCheckInput = { role: string; dependencies: TeardownDependencies };

/** The input of `recordedInstance`: the spare, its held rows, the registry and the clock. */
export type RecordedInstanceInput = { role: string; held: number[]; registry: Record<string, SpareInstance>; now: number };

/** The input of `decisionOf`: the spare, its agent, its registry record, its held rows and the facts. */
export type DecisionInput = { role: string; agent: Pick<TeardownAgent, "status" | "paneless">; instance: SpareInstance; held: number[]; dependencies: TeardownDependencies };

/** The input of `closeInstance`: the spare, its registry record, why its work failed, and the facts. */
export type CloseInstanceInput = { role: string; instance: SpareInstance; failed: string | undefined; dependencies: TeardownDependencies };

/** The input of closing a workspace: the spare, the workspace id and the facts. */
export type CloseWorkspaceInput = { role: string; id: string; dependencies: TeardownDependencies };

/** The input of `settleAbsentRole`: the spare, its registry record, the agents and the facts. */
export type SettleAbsentRoleInput = { role: string; instance: SpareInstance; agents: LiveAgent[]; dependencies: TeardownDependencies };

/** The input of `spareWorktrees`: the spare, its rows, the checkout its worktrees are listed in, and the git runner. */
export type SpareWorktreesInput = { role: string; rows: number[]; repoRoot: string; run?: (command: string, arguments_: string[], options?: object) => string };

/** The tracker a spare's row lives in: `repository` is left out for the first tracker, which the teardown asks as it always has. */
export type SpareTracker = Readonly<{ repository?: string }>;
