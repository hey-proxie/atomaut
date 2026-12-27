import type { KeyedClosedClaimedRow } from "./rows-claims-closed.types.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";
import type { AgentListing, GhRunInRepository, LineSink } from "./index.types.ts";

/** The closed claims the tick read, with the herdr listing they were decided from. */
export type ClosedClaimsRead = { rows: KeyedClosedClaimedRow[] | null; agents: AgentListing[] | null; };

/** A tracker's row number, with the tracker key it belongs to. */
export type TrackerMember = { key: string; number: number; };

/** One tracker's closed-row read: the rows asked of it, and how the read is made. */
export type ClosedRowsOfTracker = { key: string; numbers: number[]; many: boolean; run: GhRunInRepository; log: LineSink; };

/** A tracker the project declares, by its repository. */
export type TrackerRepository = { repo: string; };

/** The inputs of `sayUnreadTracker`, by name. */
export type UnreadTrackerInput = { key: string; tracker: TrackerRepository | undefined; many: boolean; log: LineSink; };

/** Returns the ticket port of one tracker's scope. */
export type PortFor = (scope: string) => TicketPort;

/** The environment the switches are read from. */
export type Environment = Record<string, string | undefined>;

/** The options of `settleOverdueLists`, by name. */
export type OverdueSettleOptions = {
  portFor: PortFor; dir?: string; env?: Environment; log?: LineSink; now?: number; scope?: string;
};

/** The inputs of `writeChangedLists`, by name. */
export type WriteChangedListsInput = { lists: any[]; path: string; portFor: PortFor; scope: string; now: number; log: LineSink; };

/** The inputs of writing one overdue list. */
export type OverdueListWrite = { order: any; key: string; path: string; portFor: PortFor; scope: string; now: number; log: LineSink; };

/** The inputs of writing one overdue list, and what the tick has already written. */
export type OverdueListWriteOrKeep = OverdueListWrite & { last: unknown; kept: Set<any>; };

/** The inputs of keeping an overdue order whose list could not be written. */
export type RefusedOverdueOrder = { order: any; err: unknown; kept: Set<any>; last: unknown; log: LineSink; };
