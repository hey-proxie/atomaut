import type { CommandStoppedBody } from "../host-pressure/pressure-watch/pool-stopped.types.ts";
import type { Peak, Peaks } from "../host-pressure/resource-use/peaks.types.ts";
import type { Answer, Ask, Asker, Budget, Lease, Ledger, Look, Wanted } from "./index.types.ts";
import type { Asks } from "./waiting/gives-way.types.ts";
import type { WaitingStart } from "./waiting/waiting-starts.types.ts";

export type Reply = (answer: Answer) => void;

/** A request that waits: withdrawn by `withdraw`. */
export type Pending = Readonly<{ withdraw: () => void }>;

/** When an ask that waits last began to be passed over (`from`), and, for a suite, when a later one first started past it (`passedAt`, HEY-552). */
export type Patience = { from: number; passedAt?: number };

/** An ask that waits, or is being answered: when it asked (`since`), and the service it is of when it is in no run. `below` marks a suite that waits only for the host, beside one already running under its lease (HEY-552). A `resume` has its lease's `since`, and `askedAt` says when it was asked. */
export type Waiter = Readonly<{ ask: Ask; asker: Asker; reply: Reply; since: number; service: string | null; patience: Patience; resumes?: Resumption; below?: true; askedAt?: number }>;

/** What an ask that books a parked lease again asks for: the lease, what it wants of it, and the `least` cores it takes when it takes fewer than it wants. */
export type Resumption = Readonly<{ id: string; wanted: Wanted; least?: number }>;

/** What an ask is sized by: the host, the clock and the learnt peaks. */
export type Sizer = Readonly<{ look: () => Look; now: () => number; peaks: () => Peaks; runs: () => number }>;

/** What the desk's turns are judged by: what an ask is sized by, the asks that wait and the leases. */
export type Judging = Sizer & Readonly<{ waiters: () => readonly Waiter[]; ledger: () => Ledger; asks: (asking?: Waiter) => Asks }>;

/** The asks that wait with those in serving order. */
export type InTurn = Readonly<{ asks: Asks; inOrder: readonly Waiter[] }>;

/** Who runs a suite under a lease. */
export type SuiteRunning = Readonly<{ noting: (id: string, by: object, reply: Reply) => Reply; isRunning: (id: string) => boolean; ended: (id: string, by: object) => void; forget: (id: string) => void }>;

/** What a `suite` op names: the process whose lease the suite runs under, who holds the ask open while it runs, and when it first asked. */
export type SuiteCall = Readonly<{ pid: number; by: object; askedAt?: number }>;

/** The fewest jobs an ask needs, and the cores it could take once leases end. */
export type Bounds = Readonly<{ least: number; capacity: number }>;

/** The ask cores are kept for, and how many leases of one job may be held past it. */
export type Reservation = Readonly<{ waiter: Waiter; room: number }>;

/** The host as last looked at, its state, and how many runs are live. */
export type Seen = Pick<Look, "sample" | "state"> & Readonly<{ runs: number }>;

/** What the desk reads: the host as last looked at, the live runs, the learnt peaks, which run a process is in, and whether it lives. */
export type DeskSeams = Readonly<{
  look: () => Seen;
  peaks: () => Peaks;
  unitOf: (pid: number) => string | null;
  /** The service outside the runs whose memory the process `pid` grows, or null. */
  serviceOf: (pid: number) => string | null;
  isAlive: (pid: number) => boolean;
  now: () => number;
  /** The rounds on open pull requests that wait for CPU (HEY-526); left out, none waits. */
  starts?: () => readonly WaitingStart[];
  /** Whether `unit` is the run of a ticket the board queued itself (HEY-523), whose asks are served last. */
  isFilled: (unit: string | null) => boolean;
  newId: () => string;
  log: (line: string) => void;
  /** Keep `peak` under each of `keys`. */
  learn: (keys: readonly string[], peak: Peak) => void;
  /** Say on the log of the run `unit` that a command of it was stopped. */
  stopped: (unit: string, body: CommandStoppedBody) => void;
  /** Told when a lease is put on the ledger, changed there or taken off it (HEY-610). */
  changed?: () => void;
}>;

/** A test of whether a lease is gone, which a lease that its holder no longer keeps is. */
export type LeaseTest = (lease: Lease) => boolean;

/** A refusal's reason, as read from an answer that was refused. */
export type Reasoned = Readonly<{ reason: string }>;

/** The jobs an ask may name, when it names any. */
export type JobsOption = Readonly<{ jobs?: number }>;

/** The sums of the leased jobs after each step of a release, and how many asks still wait. */
export type SumsAndWaiting = Readonly<{ sums: number[]; waiting: number }>;

/** A lease that started with `startedJobs` and is asked for its share while `running`. */
export type ElasticCorrection = Readonly<{ startedJobs: number; running: number }>;

/** One figure of a lease, such as its jobs or its memory. */
export type LeaseFigure = (lease: Lease) => number;

/** What a command is sized by: the learnt peaks, the asker's budget, the look at the host, and the memory its jobs may take together. */
export type Sizing = Readonly<{ peaks: Peaks; budget: Budget; look: Look; room: number }>;
