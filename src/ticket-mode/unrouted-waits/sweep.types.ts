import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";
import type { TicketRequest } from "../dependency-updates/request.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import type { WaitingRun } from "../session-asks/session-answers.types.ts";
import type { WaitKind } from "./detect.ts";
import type { FiringWait } from "./detect.types.ts";
import type { FixMerge, FixRunning } from "./running.types.ts";

/** What the sweep reads and writes, and the clock and log it uses. */
export type WaitSweepDependencies = Readonly<{
  store: Readonly<{ get: () => Queue }>;
  source: Pick<TicketSource, "read" | "comment" | "pullStates">;
  /** Whether the version of the tool the board runs contains the merged pull request at an address (`running.ts`). */
  fixRunning: (url: string, merge: FixMerge) => Promise<FixRunning>;
  /** `unrouted-waits.json`. */
  statePath: string;
  /** `dependency-tickets.json`, where the writer path records what it was asked for. */
  dependencyPath: string;
  /** The asks of the person's session that have no answer. A file that cannot be read THROWS. */
  unanswered: () => readonly WaitingRun[];
  now: () => number;
  log: (line: string) => void;
  /** The rule for the reads the sweep asks again by itself (HEY-448). */
  reads: Pick<RepeatedReads, "missed" | "answered">;
}>;

/** Settles the open tickets of one kind of wait, with the cases of that kind that fired. */
export type KindSettler = (kind: WaitKind, cases: readonly FiringWait[]) => Promise<void>;

/** The sweep and the requests it hands the dependency sweep. */
export type WaitSweep = Readonly<{ sweep: () => Promise<void>; requests: (tickets: Readonly<Record<string, DependencyEntry>>) => readonly TicketRequest[] }>;


/** An action a test awaits, which has no result. */
export type AsyncAction = () => Promise<void>;

/** A comment the sweep posted on a ticket in a test: the ticket's key and the comment's body. */
export type CommentRecord = { key: string; body: string };
