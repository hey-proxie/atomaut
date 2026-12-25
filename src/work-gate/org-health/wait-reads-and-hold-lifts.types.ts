import type { GhRun, LineSink } from "../index.types.ts";
import type { HoldLift, RefFact, StaleWait, WaitItem } from "../../holds/wait-condition.types.ts";
import type { ReleaseFactReaders } from "../held-on-satisfied-orders.types.ts";
import type { releaseHoldViaModule } from "./wait-reads-and-hold-lifts.ts";

/** The holds the gate may lift (`lifts`), and the stale waits that still need a session (`remaining`). */
export type HoldLiftPlan = { lifts: HoldLift[]; remaining: StaleWait[]; };

/** The seams for releasing the lifted holds: the release, and the log of each lift that held. */
export type HoldLiftReleaseSeams = { release?: typeof releaseHoldViaModule; log?: LineSink; };

/** The inputs of `waitTickFacts`: the open pull requests and rows, the clock, the runner and the release readers. */
export type WaitTickFactsInput = { prsRead: any[] | null; openRowsRead: any[] | null; now: number; run?: GhRun; readers?: ReleaseFactReaders; };

/** The inputs of `readWaitFacts`: the wait items, the open lists the tick holds, the runner and the read bound. */
export type WaitFactsInput = { items: WaitItem[]; open: any[]; run: GhRun; limit?: number; };

/** A referenced item: its key, its repository (`null` for the home one) and its number. */
export type ReferencedItem = { key: string; repo: string | null; number: number; };

/** The inputs of `readRefFacts`: the references to read, the open lists the tick holds, the runner and the read bound. */
export type RefFactsInput = { refs: ReferencedItem[]; open: any[]; run: GhRun; limit?: number; };

/** The options of the reader that answers a reference from the open lists or one `gh api` call. */
export type RefFactReaderOptions = { run: GhRun; limit: number; };

/** Where a referenced item lives: its repository (`null` for the home one) and its number. */
export type WaitRefLocation = { repo: string | null; number: number; };

/** The reference facts keyed by each reference's key. */
export type RefFactsByKey = Record<string, RefFact>;
