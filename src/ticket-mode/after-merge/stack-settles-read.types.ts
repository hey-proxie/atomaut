// @ts-check
import type { CodeHost, StackSettle } from "../../plugins/contracts/code-host.ts";
/** What was last read of a repository: when, from what time on, and what it answered (null: it could not be asked). */
export type KeptSettles = Readonly<{ at: number; since: number; settles: readonly StackSettle[] | null }>;

/** What a read needs: the code host, what was kept by repository, and the clock. */
export type StackReads = Readonly<{ codeHost: Pick<CodeHost, "readStackSettles">; kept: Map<string, KeptSettles>; now: () => number }>;

