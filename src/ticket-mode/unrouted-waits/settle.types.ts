import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { TicketRequest } from "../dependency-updates/request.types.ts";
import type { WaitKind } from "./detect.ts";
import type { FiringWait } from "./detect.types.ts";
import type { KindRecord } from "./state.types.ts";
import type { WaitSweepDependencies } from "./sweep.types.ts";

/** The sweep's dependencies whose tracker can post a comment. */
export type CommentingSweep = WaitSweepDependencies & Readonly<{ source: Offering<WaitSweepDependencies["source"], "comment"> }>;

/** The sweep's tracker, when it can list the pull requests of a ticket. */
export type PullsLister = Offering<WaitSweepDependencies["source"], "pullStates">;

/** What settling a kind needs: the sweep's dependencies, where it puts the requests due, and how it says a line once. */
export type Settling = Readonly<{ dependencies: WaitSweepDependencies; ask: (request: TicketRequest) => void; sayOnce: (line: string) => void }>;

/** A kind's filed ticket: the kind, its record, the ticket's key, and the cases of the kind that fire. */
export type KindTicket = Readonly<{ kind: WaitKind; record: KindRecord; ticket: string; cases: readonly FiringWait[] }>;

/** A filed ticket as the tracker read it: the ticket, or null when it is gone. */
export type TicketRead = Readonly<{ ticket: Ticket | null }>;

/** What a case comment is built from: the kind, the ticket it goes on, and the new cases it names. */
export type CaseCommentInput = Readonly<{ kind: WaitKind; ticket: string; fresh: readonly FiringWait[] }>;

/** What a request for one generation of a kind is built from: its cases, and the cases the earlier generations were told of. */
export type RequestForInput = Readonly<{ dependencies: WaitSweepDependencies; kind: WaitKind; generation: number; cases: readonly FiringWait[]; told?: readonly string[] }>;

/** The state of each pull request of a ticket, by its address. */
export type PullStates = Readonly<Record<string, string>>;

/** The pull requests of a ticket as the tracker reads them, or why they cannot be read. */
export type PullsRead = Readonly<{ pulls: PullStates }> | Readonly<{ why: string }>;
