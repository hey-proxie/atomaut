import type { UnleasedHolder } from "../../suite-slots/unleased-holders.types.ts";
import type { command } from "./budget-command.test.support.ts";
import type { Ask, BudgetAnswer, BudgetRequest, CommandDependencies, EndWait } from "./index.types.ts";

/** A verb of `budget`: it does what its request asks over the dependencies, and gives its exit code. */
export type Verb = (dependencies: CommandDependencies, request: BudgetRequest) => Promise<number>;

/** A budget, with the `note` that says the board did not give it. */
export type Answered = BudgetAnswer & Readonly<{ note?: string; unleasedHolders?: readonly UnleasedHolder[] }>;

/** A command's scope: its unit name, whether it can be held to a memory cap, and the `systemd-run` arguments that keep the command's words. */
export type Scope = Readonly<{ name: string; isCapped: boolean; verbatim: readonly string[] }>;

/** A command to run under a share: what to ask for, the command, whether it is a run's, the scope it gets, if any, when it was read as one that runs one process, the words that name it (HEY-434), whether the caller itself asked for an elastic lease (HEY-526), and whether it is a review's (HEY-610). */
export type Shared = Readonly<{ ask: Ask; command: readonly string[]; inRun: boolean; scope: Scope | null; oneProcess?: string; askedElastic?: true; isReview?: true }>;

/** A callback that runs when a `systemctl` change of a scope's cap is made. */
export type OnRaise = () => void;

/** A scope capped at `cap`: its changes go into `said`, and each one ends as `onRaise` does. */
export type CappedOptions = Readonly<{ cap: number; said: string[]; onRaise: OnRaise }>;

/** The jobs a JSON budget names. */
export type JobsAnswer = Readonly<{ jobs: number }>;

/** The lease a JSON budget lists as held far below what it could hold. */
export type CouldHoldLease = Readonly<{ couldHold: number }>;

/** A command as a test made it. */
export type Made = Awaited<ReturnType<typeof command>>;

/** Whether a command is held to a memory cap, and whether what it does not use goes back. */
export type Capping = Readonly<{ isCapped: boolean; goesBack?: boolean }>;

/** What the words of a granted share are worked out from: what was asked, and whether it is held to a cap. */
export type Told = Readonly<{ ask: Ask; capping: Capping }>;

/** What was asked, with the `oom` count of the parent slice from before the command started, null when it could not be read, and whether SIGTERM ended it after a memory kill. */
export type Killed = Shared & Readonly<{ oomBefore: number | null; isTerminated: boolean }>;

/** Under what `name` a run asks, and the `scope` it gets, if any. */
export type Asking = Readonly<{ name: string; scope: Scope | null }>;

/** A suite's recorded wait, once there is one: how to say it is over. */
export type SuiteWaitNoted = { over?: EndWait };
