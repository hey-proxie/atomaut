import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { createFakeTracker } from "../../../plugins/fakes/tracker.ts";
import type { deadlock } from "./pool-ticket-wait.test.support.ts";

export type Source = TicketSource & Partial<ReturnType<typeof createFakeTracker>>;

export type Deadlock = Awaited<ReturnType<typeof deadlock>>;

/** How a waiting run is set up: its tracker, what its worker writes, and what happens before it writes it. */
export type Scenario = Readonly<{ source?: Source; outcome?: Record<string, unknown>; before?: (run: Deadlock) => Promise<void> }>;

/** Whether the board's last read lists the relation a person made. */
export type PersonRelation = Readonly<{ isRead: boolean }>;
