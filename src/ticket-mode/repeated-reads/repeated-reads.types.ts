import type { RepeatedReads } from "./repeated-reads.ts";
import type { CallLedger, CallService, Clock } from "../outside-calls/call-outcomes.types.ts";
import type { OutageLines } from "../outside-calls/outage-lines.types.ts";

/** What the rule is told of one read that failed and that a sweep asks again. */
export type Miss = Readonly<{
  /** The kind of read and its subject, such as `ci HEY-1 owner/repo`: one read's failures are counted under it. */
  key: string;
  /** The service whose outage this read's failure may be part of; none for a read that is not of one. */
  service?: CallService;
  /** What could not be read and what is not being done meanwhile, naming the subject. */
  words: string;
  /** What is not being done meanwhile, with no subject, so that one outage names each thing once. */
  undone: string;
  /** How often the read is asked, in ms; {@link DEFAULT_CADENCE_MS} when left out. */
  everyMs?: number;
}>;

/** What the rule reads and writes: a clock, the ledger of the calls the board makes and its log. */
export type ReadsDependencies = Readonly<{ now: Clock; calls: CallLedger; log: (line: string) => void; outages?: OutageLines }>;

/** What tells one board's reads from another's: its clock and its ledger of calls. */
export type BoardReads = Readonly<{ now: Clock; calls?: CallLedger; outages?: OutageLines }>;

/** A read put in its service's outage or left out of it, and whether it opened the outage. */
export type Joined = Readonly<{ failing: Failing; isOpening: boolean }>;

/** One read that has failed and not answered since. */
export type Failing = Readonly<{ miss: Miss; firstAt: number; askedAt: number; isSaid: boolean; isInOutage: boolean }>;

/** One service's outage: when it began, whether its error was said, and whether the breaker's outage lines say it and its end (HEY-503). */
export type Outage = Readonly<{ since: number; isSaid: boolean; isHandedOver?: boolean }>;

/** One board's reads, and the context that asked of them last, whose clock times them. */
export type Board = { seen: BoardReads; readonly reads: RepeatedReads };
