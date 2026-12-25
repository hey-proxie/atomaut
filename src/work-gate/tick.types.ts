import type { claimStallsNow } from "./claim-stall-tick.ts";
import type { ClaimFactsOfTick } from "./claim-stall-tick/claim-row-readings.types.ts";
import type { EmergencyPriorityOption } from "./cause-parts/emergency-priority-reading.types.ts";
import type { KeyedClosedClaimedRow } from "./rows-claims-closed.types.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";
import type { WaitFacts } from "../holds/wait-condition.ts";
import type { AgentListing, GhRun, GhRunInRepository, LineSink } from "./index.types.ts";
import type { readOtherScopes } from "../work-gate.ts";

/** The `claimStallsNow` seams the tick may stub, beside the run and the open-rows pacing. */
export type ClaimStallSeamsExtra = { run?: GhRunInRepository; openRowsPaced?: boolean; };

/** The seams `claimStallsWithFacts` is given beside its facts. */
export type ClaimStallSeams = Pick<NonNullable<Parameters<typeof claimStallsNow>[2]>, "tick" | "merged" | "elsewhere" | "log"> & ClaimStallSeamsExtra;

/** The inputs of `claimStallsWithFacts`, by name. */
export type ClaimStallsWithFactsInput = {
  prs: Parameters<typeof claimStallsNow>[2]["prs"]; otherScopes: ReturnType<typeof readOtherScopes>; seams?: ClaimStallSeams; waitFacts?: WaitFacts | null;
};

/** What the stall pass made, with the facts it was decided from. */
export type ClaimStallsWithFactsResult = { claimStalls: ReturnType<typeof claimStallsNow>; claimFacts: ClaimFactsOfTick | null | undefined; };

/** One other tracker's closed rows, with its repository and the agents that were listed. */
export type KeyedTrackerRows = { repo: string; rows: KeyedClosedClaimedRow[]; agents: AgentListing[] | null; };

/** The closed claims the tick read, with the herdr listing they were decided from. */
export type ClosedClaimsRead = { rows: KeyedClosedClaimedRow[] | null; agents: AgentListing[] | null; };

/** The closed claims read split into the home tracker's and each other tracker's by key. */
export type SplitClosedClaims = { home: ClosedClaimsRead | null; keyed: Map<string, KeyedTrackerRows>; };

/** The options of `redPrFacts`: whether a pull request's hold still excuses it. */
export type RedPrOptions = { holdStands?: (pr: any) => boolean; };

/** An order's cause and subject, as `redPrFacts` reads the decided orders. */
export type DecidedOrderRef = { cause: string; subject: string; };

/** A tracker's row number, with the tracker key it belongs to. */
export type TrackerMember = { key: string; number: number; };

/** One tracker's closed-row read: the rows asked of it, and how the read is made. */
export type ClosedRowsOfTracker = { key: string; numbers: number[]; many: boolean; run: GhRunInRepository; log: LineSink; };

/** A tracker the project declares, by its repository. */
export type TrackerRepository = { repo: string; };

/** The inputs of `sayUnreadTracker`, by name. */
export type UnreadTrackerInput = { key: string; tracker: TrackerRepository | undefined; many: boolean; log: LineSink; };

/** The options of `offerHierarchyNow`, by name. */
export type OfferHierarchyOptions = { run?: GhRun; stateDir?: string; now?: number; emergency?: EmergencyPriorityOption; };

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

/** The queue's tick: the lines it wrote. */
export type QueueTick = () => string[];
