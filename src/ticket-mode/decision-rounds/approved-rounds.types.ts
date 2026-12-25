import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What the pool's last look says of a round's approval: `unread` when it cannot say, which leaves the mark as it is. */
export type Approval = "approved" | "not approved" | "unread";

/** A pool for a test: the pool's context, and the one queued round as the store holds it now. */
export type TestPool = Readonly<{ ctx: PoolContext; round: () => Entry }>;
