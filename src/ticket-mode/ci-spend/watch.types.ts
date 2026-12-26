import type { BudgetStepRecord } from "./store.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { board } from "./watch.test.support.ts";
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";

/**
 * What a test asks of the board: the `budget` in weighted minutes, the `runs` the code host holds for the branch, a code host without `readBranchCi` (`readsBranches: false`, as a plugin of contract 1.21 is), a run already `finished`, `others`
 * queued beside NBF-1, the async seam prompts go through (`promptAsync`) and the `hostFile` the sweep reads.
 */
export type BoardOptions = Readonly<{ budget: number; runs: BranchCiRun[]; readsBranches: boolean; finished: boolean; others: number; promptAsync?: (arguments_: string[]) => Promise<string>; hostFile?: string }>;

/** The clock a test moves, from a minute past `T0`. */
export type Clock = Readonly<{ now: () => number; advance: (ms: number) => void }>;

/** What herdr refuses every prompt to a pane with, or null when it takes them. */
export type Prompting = { refusal: string | null };

/** The fake pool, the fake code host and what a test moves on them. */
export type World = Readonly<{ made: ReturnType<typeof poolFixture>; fake: ReturnType<typeof createFakeCodeHost>; clock: Clock; prompting: Prompting }>;

/** A step that lets the board take one pass, and the pass after it. */
export type Tick = () => Promise<void>;

export type Rig = Awaited<ReturnType<typeof board>>;

/** Whether the person is talking to a run: the flag the board reads from its entries. */
export type TalkFlag = { talk: boolean };

/** A step taken while the board works, such as the moment a visibility is asked. */
export type Meanwhile = () => void;

/** Puts back what was written to stderr, when the capture ends. */
export type Restore = () => void;

/** A run the board queued again, as its log says: why. */
export type RequeuedEvent = { why: string };

/** A round the board's log records: what caused it. */
export type RoundEvent = { cause: string };

/** What a sweep holds of one run while it acts on the budget: the settings it read, and whether the run is advisory. */
export type Spending = Readonly<{ entry: Entry; weighted: number; budget: number; advisory: boolean }>;

export type ReadBranchCi = NonNullable<PoolContext["codeHost"]["readBranchCi"]>;

export type HoldFacts = Readonly<{ key: string; reason: string; recorded: BudgetStepRecord }>;

/** The repositories of one ticket as one read found them: the runs read, and whether every repository answered. */
export type ReadOfRepositories = Readonly<{ read: BranchCiRun[]; readInFull: boolean }>;

/** The time a sweep notes for a ticket, and the map it is kept in. */
export type TimeNote = Readonly<{ times: WeakMap<PoolContext, Map<string, number>>; context: PoolContext; key: string; now: number }>;

/** One repository of a ticket's run, as the read of its workflow runs needs it. */
export type RepositoryRead = Readonly<{ context: PoolContext; entry: Entry; repository: string; readBranchCi: ReadBranchCi }>;

/** The repositories a ticket's run works in, and the clone they are read from. */
export type RepositoryNames = Readonly<{ repositories: NonNullable<PoolContext["codeHost"]["repositories"]>; clone: string }>;

/** What a read of a branch's workflow runs in a repository answered. */
export type RunsRead = Readonly<{ fullName: string; runs: readonly BranchCiRun[] | null }>;
