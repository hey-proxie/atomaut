import type { ReasonNow } from "../../suite-slots/suite-slot-wait-report.types.ts";
import type { UnleasedHolder } from "../../suite-slots/unleased-holders.types.ts";
import type { HostSample, Sample } from "../host-pressure/sample.types.ts";
import type { Pressure, PressureState } from "../host-pressure/state.types.ts";
import type { Learnt, LearntLine } from "./booking/learnt-cores.types.ts";
import type { LeaseMemory } from "./booking/lease-memory.types.ts";
import type { CheckoutReads } from "./leased-command/command-key.types.ts";
import type { GivingBack } from "./resizing/called-back.types.ts";
import type { HeldBack } from "./resizing/held-back.types.ts";
import type { CoresUsed, IdleCores } from "./resizing/idle-cores.types.ts";
import type { LentLine, LoanSeen } from "./resizing/loans.types.ts";
import type { RecentUse } from "./resizing/memory-return.types.ts";
import type { ParkedWords } from "./waiting/parking.types.ts";

/** What `budget` was asked by its arguments: the flags, the words that are none, and the command after `--`. */
export type BudgetRequest = Readonly<{ wide?: boolean; suite?: boolean; ownJobs?: boolean; name?: string; jobs?: number; minJobs?: number; memoryBytes?: number; running?: number; wait: boolean; single: boolean; elastic: boolean; json: boolean; words: readonly string[]; command: readonly string[] }>;

/** How a share is come by: the jobserver, which rejects when it does not answer, this machine's own estimate, where its notes go, the host's journal (nowhere when absent), and how it waits (a timer when absent). */
export type ShareSeams = Readonly<{ connect: () => Promise<JobserverClient>; local: () => Promise<Budget>; err: (line: string) => void; journal?: (line: string) => void; pause?: (ms: number) => Promise<unknown> }>;

/** A share of the host: its figures, the lease it is held by, and how to give it back by closing. */
export type Share = Readonly<{ lease: string; jobs: number; workers?: number; memoryBytes: number; bookedBytes?: number; perJobBytes?: number; allowedPerJobBytes?: number; coreCut?: true; isLimitBooked?: true; learnt?: Learnt; close: () => void }>;

/** What the command reads and does on the machine: its share seams, its unit control and its own process figures. */
export type CommandDependencies = ShareSeams & UnitControl & CheckoutReads & Readonly<{
  env: NodeJS.ProcessEnv;
  /** The pid namespace `pid` is in, where `/proc` says (HEY-610). */
  pidNamespace?: string;
  out: (line: string) => void;
  /** Whether a command can be started in a scope of its own, with these `systemd-run` property arguments. */
  canScope: (properties: readonly string[]) => Promise<boolean>;
  /** The path of this process's own cgroup, or null when it cannot be read. */
  cgroup: () => string | null;
  /** Name a wait for a lease to the suite slot this process may run in; the answer says it is over. */
  leaseWait?: () => Promise<LeaseAnswered>;
  /**
   * Record that a suite waits to start, and say why: `reason` at once, then what `reasonNow` reads, each minute. The answer, called once it no longer waits, ends the record and notes how long it was.
   */
  suiteWait?: (reason: string, reasonNow: ReasonNow) => EndWait;
  /** The holders of the host's suite slots that have no lease (HEY-546); left out, none is named. */
  unleasedHolders?: () => readonly UnleasedHolder[];
  /** The text of the `memory.events` of the slice this process is in, or null when it cannot be read; left out, it cannot. */
  sliceMemoryEvents?: () => string | null;
  /** The text of `file` of the cgroup this process is in, or null when it cannot be read; left out, it cannot (HEY-610). */
  ownCgroupFile?: (file: string) => string | null;
  /** Run `argv` with `env`, and answer how it ended. An interrupt ends all it started, and then `stopRest`. The command starts with the out-of-memory score `oomScore`, when one is given. */
  run: (argv: readonly string[], environment: NodeJS.ProcessEnv, how?: RunHow) => Promise<number>;
  pid: number;
  now: () => number;
}>;

/** What `budget run --elastic` tells its command of its lease, in `SHARE_ENV`. */
export type ShareTold = Omit<ShareAsk, "running" | "jobs">;

/** `state` is null on a host that cannot be read. `short` says the host is under its memory floor. */
export type Budget = Readonly<{ jobs: number; memoryBytes: number; state: Pressure | null; reason: string; short?: true }>;

/** What a budget is worked out from: the host, its state, the leases and the cores the live runs hold together (`run-cores.ts`, HEY-446). */
export type Look = Readonly<{ sample: Sample; state: PressureState | null; ledger: Ledger; runCores: number }>;

/** Who asks: its run, null for a person's shell, and its process. `single` is one process that asks for a total of memory. */
export type Asker = Readonly<{ unit: string | null; pid: number; single?: true }>;

/** What is kept back from every lease for short work. */
export type Reserve = Readonly<{ tokens: number; memoryBytes: number }>;

/** A look at a host that can be read. */
export type ReadLook = Look & Readonly<{ sample: HostSample }>;

/** What is asked for. `coreCut` says its jobs were cut to the free cores (HEY-306). `memoryBytes` is what is booked, and `allowedBytes` what the command is held to when that is more (HEY-446). `workers` is how many a wide ask starts, whose memory `memoryBytes` is (HEY-528). `isLimitBooked` says the limit of its scope is just what it is allowed, with no headroom (HEY-560), which is more than `memoryBytes` for one booked its typical figure (HEY-658). */
export type Wanted = Readonly<{ jobs: number; memoryBytes: number; allowedBytes?: number; coreCut?: true; workers?: number; added?: number; isLimitBooked?: true; learnt?: Learnt }>;

/** The answer to a release: whether it was done, and the reason when it was not. */
export type Released = Readonly<{ ok: boolean; reason?: string }>;

/** A budget, with what each lease has booked and uses (HEY-560), the leases that hold too little (HEY-291), those their CPU quota holds back (HEY-501) and the asks that wait (HEY-306) when there are any. */
export type BudgetAnswer = Budget & Readonly<{ small?: readonly SmallLease[]; heldBack?: readonly HeldBack[]; waiting?: readonly WaitingAsk[]; held?: Held; parked?: readonly ParkedWords[]; givingBack?: readonly GivingBack[]; idleCores?: readonly IdleCores[]; leases?: readonly LeaseMemory[]; learnt?: readonly LearntLine[]; lent?: readonly LentLine[] }>;

/** What the leases hold together, and the live runs with the cores they hold (HEY-446). An older board does not say. */
export type Held = Readonly<{ jobs: number; memoryBytes: number; runs: number; runCores: number }>;

/** A connection to the jobserver. Each call rejects with {@link JobserverUnreachableError} when it gets no answer. */
export type JobserverClient = Readonly<{
  budget: (pid: number) => Promise<BudgetAnswer>;
  share: (ask: ShareAsk) => Promise<ShareAnswer>;
  acquire: (ask: Ask, onWaiting: (reason: string) => void) => Promise<Answer>;
  release: (lease: string) => Promise<Released>;
  hold: (ask: HoldAsk) => Promise<Released>;
  stopped: (ask: StoppedAsk) => Promise<StoppedAnswer>;
  /** Give back what the lease of the process `pid` has booked, until this connection closes (HEY-506). This release's runs ask with `suite`; the board still serves `park` and `resume` for those of an earlier one. */
  park: (pid: number) => Promise<Released>;
  /** Say that a break check runs inside the lease of the process `pid`, which so keeps its cores from now on; answered with how many it holds (HEY-655). An older board refuses it. */
  keep: (pid: number) => Promise<KeptAnswer>;
  /** Answer once a suite may start under the lease of the process `pid`, first asked at `askedAt`; this connection is held open while the suite runs (HEY-552). */
  suite: (pid: number, onWaiting: (reason: string) => void, askedAt?: number) => Promise<Answer>;
  /** Resolves when the connection has closed, from either end. */
  closed: Promise<void>;
  close: () => void;
  /** Lets this process end while the connection is open. */
  unref: () => void;
  /** Closes the connection as the block that took it with `using` ends. */
  [Symbol.dispose]: () => void;
}>;

/** What is asked of the desk: by which process, for what name, and how much. What is left out is worked out as the lease is given. `single` is one process that asks for a total of memory (HEY-249): it holds one token, and its total is never cut. `minJobs` is the fewest of its `jobs` it may start with (HEY-306). `capsApart` says its client caps by `allowedBytes`, so it may be booked at less (HEY-446). `command` is what the command is, whatever it is named (`command-key.ts`, HEY-467). `wide` may start more workers than it is given cores (HEY-528). `suite` is a test suite's, which the desk holds to a least and serves in turn, by `askedAt`, when it first asked (HEY-552). `learnCores` says its caller named no cores, so it may be booked at what its command was seen to use (HEY-581). `ownJobs` says the `jobs` named are atomaut's own and no caller's, so what is not used of them may be lent (HEY-616). `leastBytes` is the least a test run the desk sizes is booked, whatever its history (HEY-618). `isLeastOurs` says the desk set `minJobs`, and no caller (HEY-634). */
export type Ask = Readonly<{ pid: number; name: string; jobs?: number; minJobs?: number; memoryBytes?: number; command?: string; scope?: string; wait?: boolean; detached?: boolean; single?: boolean; elastic?: boolean; capsApart?: boolean; wide?: boolean; suite?: boolean; askedAt?: number; learnCores?: boolean; ownJobs?: boolean; leastBytes?: number; isLeastOurs?: true; runsBreakCheck?: boolean }>;

/** What the holder of an elastic lease asks (HEY-291): what it was given when it started, which a restarted board makes its lease from; the items still `running`; and the most it can use from now on (`jobs`). */
export type ShareAsk = Readonly<{ pid: number; name: string; command?: string; scope?: string; at: number; startedJobs: number; most?: number; perJobBytes: number; allowedPerJobBytes?: number; least?: number; running: number; jobs?: number; ownJobs?: boolean }>;

/** What the holder of a share that no connection holds tells the board (HEY-339): what it really has, since when (`at`), for one that started on a local estimate, why (`estimated`), and whether what its command does not use goes back (`givesBack`, HEY-525), whether that command named its memory (`namedMemory`), and whether the limit of its scope is just what it may use (`isLimitBooked`, HEY-658). */
export type HoldAsk = Readonly<{ pid: number; name: string; command?: string; scope?: string; jobs: number; memoryBytes: number; allowedBytes?: number; at: number; asked?: number; single?: boolean; elastic?: Elastic; baselineBytes?: number; estimated?: string; givesBack?: boolean; suite?: number; learnt?: Learnt; wasFixed?: boolean; ownJobs?: boolean; minJobs?: number; runsBreakCheck?: boolean; namedMemory?: boolean; isLimitBooked?: boolean }>;

/** What `budget run` tells of a command that was stopped at the cap of its scope (HEY-467). */
export type StoppedAsk = Readonly<{ pid: number; scope: string; peakBytes: number; capBytes: number }>;

/** What the next run that names no memory will be allowed. `isMost` says the host can give no more, and `isLimitBooked` that it is stopped past just that (HEY-560). */
export type NextAllowed = Readonly<{ nextBytes: number; isMost: boolean; isLimitBooked?: true }>;

export type StoppedAnswer = (Readonly<{ ok: true }> & NextAllowed) | Readonly<{ ok: false; reason: string }>;

export type KeptAnswer = Readonly<{ ok: true; jobs: number }> | Readonly<{ ok: false; reason: string }>;

export type HoldAnswer = Readonly<{ ok: true; lease: Lease }> | Readonly<{ ok: false; reason: string }>;

export type ShareAnswer = Readonly<{ ok: true; jobs: number; memoryBytes: number; reason: string }> | Readonly<{ ok: false; reason: string }>;

/** A lease, or why there is none. `waiting` is said once, and the lease follows when it fits. */
export type Answer = Readonly<{ ok: true; lease: Lease }> | Readonly<{ ok: false; reason: string; waiting?: true }>;

/** What reads and changes a unit on the machine: `systemctl --user` with `args`, answering its stdout and rejecting with what it said, and a wait. */
export type UnitControl = Readonly<{ systemctl: (commandArguments: readonly string[]) => Promise<string>; pause?: (ms: number) => Promise<unknown> }>;

export type Message = Record<string, unknown>;

/** A lease that holds far less than the host could give, with how long it has been held. */
export type SmallLease = Readonly<{ id: string; name: string; unit: string | null; service?: string; jobs: number; heldMinutes: number; couldHold: number }>;

/** A lease on the ledger. `givesBack` marks one whose booking follows what its command uses (HEY-525), `namedMemory` one of those whose command named its memory, which is watched for a while before any goes back (HEY-658), `peakBytes` is the most its scopes have held, `recent` what they held of late and `startBytes` what it booked before the booking first came down (HEY-560), or the limit of one booked under it from the start (HEY-658), and `stepAt` is when the minute before a part of its booking goes back began. `coresUsed` is what is known of the cores its scope uses (HEY-541). `suite` marks a test suite's by the fewest cores it keeps (HEY-552). `learnt` marks one booked at what its command was seen to use (HEY-581). `jobs` are the cores booked to it, `lent` those it may use beside them while nobody else is booked them, `loanSeen` what is known of its use for that, and `ownJobs` marks one whose `asked` jobs atomaut set itself (HEY-616, `loans.ts`). */
export type Lease = Readonly<{ id: string; unit: string | null; name: string; command?: string; jobs: number; memoryBytes: number; allowedBytes?: number; pid: number; at: number; scope?: string; service?: string; baselineBytes: number; detached?: true; asked?: number; single?: true; elastic?: Elastic; mostJobs?: number; coreCut?: true; passed?: true; recalled?: true; givesBack?: true; namedMemory?: true; peakBytes?: number; recent?: RecentUse; startBytes?: number; stepAt?: number; coresUsed?: CoresUsed; isLimitBooked?: true; suite?: number; learnt?: Learnt; lent?: number; loanSeen?: LoanSeen; ownJobs?: true; minJobs?: number; parked?: Readonly<{ jobs: number; memoryBytes: number }> }>;

/** A lease that has booked far more than it ever used, as an ask that waits for memory is told of it (HEY-525). */
export type UnusedBooking = Readonly<{ name: string; bookedBytes: number; peakBytes: number }>;

/** What a lease whose holder asks again for its share (HEY-291, `elastic.ts`) started with, what each of its jobs takes, and the most it can use from now on. `least` is the `--min-jobs` it named, which it gives back down to for those who wait (HEY-526). `workers` makes it a wide lease: the board resizes it, and its memory stays that of all of them (HEY-528). */
export type Elastic = Readonly<{ startedJobs: number; perJobBytes: number; allowedPerJobBytes?: number; most?: number; least?: number; workers?: number; added?: number }>;

export type Ledger = readonly Lease[];

/** The whole `sentence` for a queued ask and, when it cannot start while the runs now live are live, the clause that says so (`stuck`). */
export type QueueWords = Readonly<{ sentence: string; stuck: string | null }>;

export type WaitingAsk = Readonly<{ name: string; pid?: number; unit: string | null; service?: string; jobs?: number; least?: number; memoryBytes?: number; since: number; waitedMs: number; reason: string; freeJobs?: number; shortOfMemory?: true; reserved?: true; cannotStart?: string; unused?: readonly UnusedBooking[]; holder?: Holder }>;

/** The lease that holds the most cores, as an ask that waits for cores is told of it (HEY-655): its `name`, its holder's `label`, the `jobs` booked to it and the host's `cores`. */
export type Holder = Readonly<{ name: string; label: string; jobs: number; cores: number; isKeeping?: true }>;


/** Says that a named wait for a lease is over. */
export type LeaseAnswered = () => Promise<void>;

/** An ask for a lease, which answers when the board or this machine has decided. */
export type LeaseAsk<T> = () => Promise<T>;

/** Says that a recorded wait is over. */
export type EndWait = () => void;

/** How a command is run, beside its words and environment. */
export type RunHow = Readonly<{ stopRest?: () => Promise<unknown>; oomScore?: number }>;
