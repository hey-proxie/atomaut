import type { Scope } from "../../../events/event-queue.ts";
import type { GhRun } from "../../index.types.ts";
import type { ConditionalReads } from "./conditional-reads.types.ts";

/** The options of `readPrs`: how `gh` is run, the conditional reader, whether the read is of the checkout's own repository, and the scopes, memory file and clock it uses. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- `null` switches the conditional reader off (scope-tick-readings.ts conditionalOf), and left out lets `readPrs` decide (the gate's own call)
export type ReadPrsOptions = { run?: GhRun; conditional?: ConditionalReads | null; home?: boolean; tickScopesPath?: string; memoryPath?: string; nowMs?: number; };

/** What `readPrs` hands the scopes-aware read: how `gh` is run, the conditional reader, the tick's scopes, the memory file's path and the clock. */
export type ScopesReadPr = Readonly<{ run: GhRun; conditional: ConditionalReads | null; scopes: Scope[] | null; memoryPath: string | undefined; nowMs: number; }>;

/** What narrowing the open list is given: the scopes-aware read, the tick's scopes, the memory file and the repository. */
export type NarrowedOpenPrsInput = { pr: ScopesReadPr; scopes: Scope[]; memoryFile: string; repo: string; };

/** Why the open list could not be narrowed: the reason, and the detail said with it. */
export type NarrowingFallback = { reason: string; detail: string; };

/** What the whole open list is read with when the narrowing fell back: the scopes-aware read, the memory file, the repository and the reason. */
export type ReadWholeNotedInput = { pr: ScopesReadPr; memoryFile: string; repo: string; narrowed: NarrowingFallback; };

/** What remembering the open list is given: the memory file, the repository, the list and the time it was read. */
export type RememberOpenPrsInput = { memoryPath: string; repo: string; prs: any[]; readAtMs: number; };

/** The detail of one pull request by its number, as `pr view` gives it. */
export type PrViewReader = (number: number) => any;
