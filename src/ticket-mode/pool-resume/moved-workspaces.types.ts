import type { ListedAgent } from "../../agents/herdr-agents.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** What {@link reseatMovedRun} runs over: the pool, the pass's listing, the run, the listed workspace ids and the run names seen. */
export type ReseatMovedPr = Readonly<{ ctx: PoolContext; agents: readonly ListedAgent[]; entry: Entry; listedIds: ReadonlySet<string>; seen: Set<string> }>;
