// @ts-check
import type { CodeHost } from "../../../plugins/contracts/code-host.ts";
import type { StackSettle } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { RepeatedReads } from "../../repeated-reads/repeated-reads.ts";
/** What was last read of a repository: when, from what time on, and what it answered (null: it could not be asked). */
export type KeptSettles = Readonly<{ at: number; since: number; settles: readonly StackSettle[] | null }>;

/** What a read needs: the code host, what was kept by repository, the clock, and the rule for a read a sweep asks again. */
export type StackReads = Readonly<{ codeHost: Pick<CodeHost, "readStackSettles">; kept: Map<string, KeptSettles>; now: () => number; reads: Pick<RepeatedReads, "missed" | "answered"> }>;

