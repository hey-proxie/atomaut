import type { TicketPort } from "../../../ticket-port/port.types.ts";
import type { LineSink } from "../../index.types.ts";

/** What `withStaleRefusals` is given for one repository: the ticket port's one write, the record on the pull request. */
export type StaleRefusalPort = Pick<TicketPort, "postDecision">;

/** Finds the ticket port of one repository, by `owner/name`. */
export type StaleRefusalPortFor = (scope: string) => StaleRefusalPort;

/** The options of `withStaleRefusals`: the port of each repository, the tick's environment, the log, the clock and the repository. */
export type StaleRefusalOptions = { portFor?: StaleRefusalPortFor; env?: Record<string, string | undefined>; log?: LineSink; now?: number; scope?: string; };

/** The pull requests whose stale refusal is being recorded, with the port, the repository, the clock and the log they are recorded with. */
export type StampedNumbersInput = { prs: any[]; required: string[] | null; portFor: StaleRefusalPortFor; scope: string; now: number; log: LineSink; };

/** One pull request whose stale refusal is being recorded, with the port, the repository, the clock and the log. */
export type StampedRefusalInput = { number: number; pr: any; portFor: StaleRefusalPortFor; scope: string; now: number; log: LineSink; };

/** One stale refusal that is being recorded on its pull request, with the commit it was made at. */
export type RecordedOrSaidInput = { number: number; pr: any; oid: string; portFor: StaleRefusalPortFor; scope: string; now: number; log: LineSink; };

/** The record written on one pull request for a stale refusal: the pull request, its number, the commit it was made at and where it goes. */
export type RecordStaleRefusalInput = { pr: any; number: number; oid: string; portFor: StaleRefusalPortFor; scope: string; now: number; };
