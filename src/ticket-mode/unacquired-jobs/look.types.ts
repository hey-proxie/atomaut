import type { CiRun } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Judgement } from "./judge.types.ts";
import type { UnacquiredRecord } from "./store.types.ts";

/** What a look needs of the board: its code host, its clock and its state folder. */
export type LookContext = Pick<PoolContext, "codeHost" | "now"> & Readonly<{ settings: Pick<PoolContext["settings"], "stateDir"> }>;

/** The run looked at: where it is, and the pull request it is of, null for a scheduled run. */
export type RunAsk = Readonly<{ repository: string; runId: number; pull: string | null; workflow?: string }>;

/** One attempt of a run, by where it is. */
export type AttemptAsk = Readonly<{ repository: string; runId: number; attempt: number }>;

/** What the caller hides: the names of the jobs no worker is told of, and whether the run is the board's to mend (`isHeld`). */
export type Looked = Readonly<{ hidden: readonly string[]; isHeld: boolean }>;

/** A look at one run: where it is, its key among the records, what is kept of it, and the caller's sight of it. */
export type Looking = Readonly<{ ask: RunAsk; key: string; record: UnacquiredRecord | undefined; sight: string | undefined }>;

/** A run that is held, with its read and its judgement. */
export type Held = Readonly<{ run: CiRun; judged: Extract<Judgement, { kind: "held" }> }>;

/** A rerun that is due: the run, the record as it is asked, and the addresses of its failed jobs. */
export type Rerunning = Readonly<{ run: CiRun; record: UnacquiredRecord; addresses: readonly string[] }>;

/** The run that has ended, and the jobs of it that no worker is told of. */
export type EndedRunHidden = Readonly<{ run: CiRun; hidden: readonly string[] }>;

/** A refused rerun: the try it asked for, and the host's reason. */
export type RefusedRerun = Readonly<{ asked: UnacquiredRecord; why: string }>;
