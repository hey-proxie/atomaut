import type { WatchedCall } from "../accepted-writes/scope.types.ts";
import type { CallLedger, CallService } from "./call-outcomes.types.ts";
import type { BreakerState, OutageLines } from "./outage-lines.types.ts";
import { type ServiceUnavailableError } from "./outside-client/service-unavailable.ts";
import type { PersonWrites } from "./person-writes.types.ts";

/** What kind of failure an outside call had, which decides whether it is retried. */
export type FailureKind = "network" | "server" | "rate-limit" | "unavailable" | "refused";

/** One of GitHub's allowances, each counted and reset on its own. */
export type CallPool = "graphql" | "rest" | "search";

/**
 * What a service answered a call that failed, as the plugin that made it read it: the kind of call, the allowance it spends, the HTTP status when one was printed, the first line of the message (with no
 * secret in it) and when a limit's allowance returns, in ms since the epoch, or null when the service gave no such time. `isSpent` says the service showed that nothing is left of the allowance.
 */
export type CallRefusal = Readonly<{ kind: string; pool: CallPool; status: number | null; message: string; reset: number | null; isSpent?: boolean }>;

/** The exit of a program that ran and stopped: its status, what it wrote to stderr and, where its plugin describes a failed call, what the service answered. */
export type ProgramExit = Readonly<{ status: number | null; stderr: string; refusal?: CallRefusal }>;

/** The outside services the ticket mode calls. */
export type OutsideService = CallService;

/** A service whose breaker is open: the failures in a row that opened it, when it lets a call through again, in ms since the epoch, and what the service answered the last of them. */
export type OpenBreaker = Readonly<{ service: OutsideService; failures: number; until: number; last?: CallRefusal }>;

/** An allowance that is spent: until when its calls are not made, in ms since the epoch, and what the service answered the call that met the limit. */
export type PoolHold = Readonly<{ until: number; refusal: CallRefusal; isUsedUp: boolean }>;

/** The allowances that are spent, each by the name its calls give it ({@link CallOptions.pool}). */
export type PoolHolds = Readonly<{
  /** The hold on `pool` now, or null when its calls may be made. */
  holding: (pool: string | undefined) => PoolHold | null;
  /** Notes that a call of `pool` met a limit, and answers the hold that now stands. */
  limited: (pool: string, refusal: CallRefusal) => PoolHold;
  /** Notes that `pool` answered, and says whether that ended its limit: an answer to a call made before a hold that still stands ends nothing. */
  answered: (pool: string | undefined) => boolean;
}>;

/** What one attempt at an outside call came to. */
export type AttemptOutcome = Readonly<{ failed: boolean; failure: unknown; kind: FailureKind | null; threw: boolean; retryInMs: number | null }>;

/** The options of one outside call: what it reads of its answer and what it may tell. */
export type CallOptions<T> = Readonly<{
  /** The HTTP status of an answer, which the rule classes as a thrown error's would be. Without it every answer that is not thrown succeeded. */
  statusOf?: (value: T) => number | undefined;
  /** Lets go of an answer that is not used, because the call is tried again: a `fetch` answer's body is read so its connection closes now. */
  release?: (value: T) => Promise<unknown>;
  /** The exit of a program's answer, which the rule classes as {@link programKindOf} does: a call that runs a program (`gh`) answers its exit and never throws for one. */
  exitOf?: (value: T) => ProgramExit | undefined;
  /** How long each attempt may take, in ms, where the call names its own time; else its service's {@link ATTEMPT_MS}. */
  attemptMs?: number;
  /**
   * The allowance the call spends, and of which account where the service counts each apart (`graphql`, `graphql@reviewer`). A call whose failure is a limit, and that carries a {@link CallRefusal}, holds
   * this name: its calls are refused until the allowance returns, and no other's.
   */
  pool?: string;
  /**
   * The call is made once: a write a second try could repeat (a comment GitHub posted before its answer was lost, a workflow dispatched twice). The breaker still refuses it and the figure still counts it; a
   * failure is the caller's at once.
   */
  once?: boolean;
  /** Told of every attempt as it ends. */
  onAttempt?: (outcome: AttemptOutcome) => void;
}>;

/** One outside call: runs an attempt for a service and answers its value. */
export type OutsideCall = <T>(service: OutsideService, attempt: (signal: AbortSignal) => Promise<T>, options?: CallOptions<T>) => Promise<T>;

/** The client that makes every outside call with its retries and breakers. */
export type OutsideClient = Readonly<{ call: OutsideCall }>;

/** The seams a client is built with: its ledger, clock, sleep and writes. */
export type OutsideClientDependencies = Readonly<{
  ledger?: CallLedger;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  attemptMs?: Readonly<Record<OutsideService, number>>;
  retryWaitsMs?: readonly number[];
  breakerFailures?: number;
  breakerOpenMs?: number;
  outageCountedOnceMs?: number;
  writes?: PersonWrites;
  /** Told what each breaker says, for the lines of an outage (HEY-503). */
  outages?: OutageLines;
}>;

/** A breaker that stops calls to a service after too many failures in a row. */
export type Breaker = Readonly<{
  /** The refusal for a call at this moment, or null when the call may be made. */
  refusal: (isWrite: boolean) => ServiceUnavailableError | null;
  /** Notes an attempt: a failure a retry could get past adds to the failures in a row, and anything else (an answer, or a refusal, which is the service answering) clears them. `refusal` is what the service answered. */
  note: (kind: FailureKind | null, refusal?: CallRefusal) => BreakerState;
}>;

/** The record of an outage of a service that is being counted once. */
export type Outage = Readonly<{
  /** Whether an outage is going on now that began under {@link OUTAGE_COUNTED_ONCE_MS} ago: a call that fails in it is the failure already counted. */
  brief: () => boolean;
  /** A counted call whose first attempt failed at `firstFailedAt` has failed for good: the outage begins then, unless one is going on. */
  begin: (firstFailedAt: number) => void;
  /** The service answered: the outage is over. */
  end: () => void;
}>;

/** One attempt that has been tried, with its value or failure. */
export type Tried<T> = Readonly<{ value?: T; failure: unknown; kind: FailureKind | null; threw: boolean }>;

/** What a call needs from its client: ledger, clock, waits and breakers. */
export type CallEnvironment = Readonly<{
  outages: OutageLines | undefined;
  ledger: CallLedger;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  attemptMs: Readonly<Record<OutsideService, number>>;
  retryWaitsMs: readonly number[];
  writes: PersonWrites;
  breakerOf: (service: OutsideService) => Breaker;
  holdsOf: (service: OutsideService) => PoolHolds;
  outageOf: (service: OutsideService) => Outage;
}>;

/** The time the first failure of a call happened, or null. */
export type FirstFailure = { at: number | null };

/** One round of attempts: done with a value, or to be tried again. */
export type Round<T> = Readonly<{ done: true; value: T }> | Readonly<{ done: false }>;

/** The state of a call while its attempts are made. */
export type AttemptState<T> = Readonly<{
  env: CallEnvironment;
  watch: WatchedCall;
  service: OutsideService;
  breaker: Breaker;
  outage: Outage;
  brief: boolean;
  first: FirstFailure;
  attempt: (signal: AbortSignal) => Promise<T>;
  options: CallOptions<T>;
  tries: number;
}>;

/** The `cause` an error may carry, read one level down. */
export type ErrorCause = { cause?: unknown };

/** The fields of an error that the failure rule reads. */
export type ErrorFields = { name?: unknown; code?: unknown; status?: unknown; exit?: unknown };

/** The status and stderr of a program's exit, as an unknown value may carry them. */
export type ExitFields = { status?: unknown; stderr?: unknown };

/** A clock that reads the time in ms since the epoch. */
export type Clock = () => number;

/** The breaker of a service. */
export type BreakerOf = (service: OutsideService) => Breaker;

/** The held allowances of a service. */
export type HoldsOf = (service: OutsideService) => PoolHolds;

/** A failure that may carry a program's exit. */
export type CarriedExit = Readonly<{ exit?: ProgramExit }>;

/** The outage record of a service. */
export type OutageOf = (service: OutsideService) => Outage;

/** What an attempt is checked against before it may start. */
export type AdmissionCheck = { writes: PersonWrites; service: OutsideService; breaker: Breaker; isWrite: boolean };

/** Whether an attempt may be made, and whether it is a probe through an open breaker. */
export type Admission = { refusal: ServiceUnavailableError | null; probe: boolean };

/** What decides whether a failed attempt is tried again within its call. */
export type RetryDecision = { kind: FailureKind | null; once: boolean | undefined; tries: number; waits: readonly number[]; };

/** What a breaker for one service is built with. */
export type BreakerSettings = { service: OutsideService; limit: number; openMs: number; now: () => number };

/** A call's attempt: given the signal that aborts it, it resolves to the answer. */
export type AttemptFunction<T> = (signal: AbortSignal) => Promise<T>;

/** What one call to a service is made with. */
export type CallRequest<T> = Readonly<{ service: OutsideService; attempt: AttemptFunction<T>; options: CallOptions<T> }>;

/** The client's seams and the service a call's attempts are made for. */
export type AttemptedTo = Readonly<{ env: CallEnvironment; watch: WatchedCall; service: OutsideService }>;

/** One attempt as it came to the call, and whether it was made once. */
export type Settled<T> = Readonly<{ tried: Tried<T>; once: boolean | undefined }>;

/** What is told to the caller about one attempt. */
export type AttemptTold<T> = { onAttempt: CallOptions<T>["onAttempt"]; tried: Tried<T>; failed: boolean; retry: boolean; waits: readonly number[]; tries: number };

/** What one try of a call is made with. */
export type OnceRequest<T> = Readonly<{ service: OutsideService; ms: number; attempt: AttemptFunction<T>; options: CallOptions<T> }>;

/** A failure as a test expects it classed: its kind and whether it is transient. */
export type ClassifiedCase = { kind: string; transient: boolean };
