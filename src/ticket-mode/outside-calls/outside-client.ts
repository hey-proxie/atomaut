// @ts-check
import { basename } from "node:path";
import { watchCall, type WatchedCall } from "../accepted-writes/scope.ts";
import { boardWrites, type PersonWrites } from "./person-writes.ts";
import { callOutcomes, type CallLedger, type CallService } from "./call-outcomes.ts";
import { trackerCall } from "./tracker-wait.ts";

/**
 * What a failure is, as far as trying again goes. `network`: the service was not reached or did not answer (a reset, a refused connection, a DNS failure, `fetch failed`, an undici socket error, a timeout).
 * `server`: the service answered that it failed (a 5xx). `rate-limit`: it asked to be called later (a 429). `unavailable`: the breaker refused the call because the service keeps failing. `refused`:
 * anything else, the service answering the request itself (a 4xx such as a 401, a GraphQL error, a programming error), which no retry can change.
 */
export type FailureKind = "network" | "server" | "rate-limit" | "unavailable" | "refused";

const NETWORK_ERROR_NAMES = new Set(["AbortError", "TimeoutError"]);
const NETWORK_ERROR_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND", "EPIPE"]);
/** undici's own codes (`UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_SOCKET`, ...) start with this. */
const UNDICI_CODE_PREFIX = "UND_ERR_";
const TOO_MANY_REQUESTS = 429;
const SERVER_ERRORS = { from: 500, to: 599 } as const;

/**
 * What a program that calls a service answered, as far as classing it needs: the status it exited with (null when it could not start or was cut at its time) and what it printed on stderr. A `gh` call is one:
 * it prints GitHub's answer (`HTTP 502`) or the network's (`connection reset`) on stderr, and that text is all a program says of why it failed.
 */
export type ProgramExit = Readonly<{ status: number | null; stderr: string }>;

/** What `gh` prints when the network failed the call, when GitHub failed it, and when GitHub asked to be called later. Anything else a `gh` that exited non-zero printed is GitHub answering the request. */
const PROGRAM_SAYS: readonly (readonly [FailureKind, RegExp])[] = [
  ["network", /timed? ?out|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|connection (?:reset|refused)|unexpected EOF|TLS|no such host|dial tcp/i],
  ["server", /\bHTTP 5\d\d\b|temporarily unavailable/i],
  ["rate-limit", /\bHTTP 429\b|rate limit/i],
];

/** What a program that never answered says when no try can get past it: it is not installed or not runnable, its arguments are too long, or it printed more than it may. */
const CANNOT_RUN = /\b(?:ENOENT|EACCES|E2BIG|ENOBUFS)\b/;

/** `err` and the error it names as its `cause`, one level down: Node's `fetch` throws `TypeError("fetch failed")` and puts the reason in the cause. PURE. */
export const withCause = (err: unknown): unknown[] => [err, (err as { cause?: unknown } | null | undefined)?.cause];

/** Which kind wins when an error and its cause are of different kinds: a transient one first, then a 429, then a refusal. */
const KIND_ORDER: readonly FailureKind[] = ["unavailable", "network", "server", "rate-limit", "refused"];

/** The kinds the client tries again within a call: a later attempt can get past each. A breaker's refusal is not tried again within the call: the breaker is what stops the next try. */
const RETRIED: ReadonlySet<FailureKind> = new Set(["network", "server", "rate-limit"]);

/**
 * Whether a failure is transient: the network, the service failing, or a service the breaker holds off for now. A run that crashed on one is started again by itself (`crash-retry.ts`), and a tracker write that
 * failed on one is tried again later (`attach-retry.ts`). A 429 is the service answering, and a caller that waits for it says so itself (`result-write-retry.ts`). PURE.
 * @param err the error a call failed with
 */
export const isTransient = (err: unknown): boolean => ["network", "server", "unavailable"].includes(failureKindOf(err));

/**
 * THE ONE RULE for what a failure of an outside call is ({@link FailureKind}). It reads the error and its cause: their type, their `code`, the numeric `status` a service's answer carries (an error a client
 * throws with the status on it, or `{ status }` for an answer that was not thrown), and the `exit` of a program that calls a service ({@link programKindOf}, the one place a program's stderr is read), never an
 * error's message text. Where the error and its cause differ, the kind earliest in {@link KIND_ORDER} wins, so an error
 * that is transient on either level is transient, as the plan attach's rule always read it (A11-216). PURE.
 * @param err the error a call failed with, read with its cause
 */
export function failureKindOf(err: unknown): FailureKind {
  const kinds = new Set(withCause(err).map(kindOfOne));
  return KIND_ORDER.find((kind) => kinds.has(kind)) ?? "refused";
}

/**
 * The kind of one error, not its cause. PURE.
 * @param err the error, read without its cause
 */
function kindOfOne(err: unknown): FailureKind {
  if (err instanceof ServiceUnavailable) return "unavailable";
  if (err instanceof TypeError && err.message === "fetch failed") return "network";
  const { name, code, status, exit } = (err ?? {}) as { name?: unknown; code?: unknown; status?: unknown; exit?: unknown };
  if (isProgramExit(exit)) return programKindOf(exit) ?? "refused";
  if (typeof name === "string" && NETWORK_ERROR_NAMES.has(name)) return "network";
  const networkCode = typeof code === "string" && (NETWORK_ERROR_CODES.has(code) || code.startsWith(UNDICI_CODE_PREFIX));
  if (networkCode) return "network";
  if (status === TOO_MANY_REQUESTS) return "rate-limit";
  if (isServerStatus(status)) return "server";
  return "refused";
}

/** Whether `status` is one of the service's own failures, an HTTP 5xx, as a number on the error or answer. PURE. */
function isServerStatus(status: unknown): boolean {
  return typeof status === "number" && status >= SERVER_ERRORS.from && status <= SERVER_ERRORS.to;
}

/** Whether `exit` is a program's answer: an error a program runner throws carries it as `exit` (the GitHub plugin's `GhFailure`). PURE. */
function isProgramExit(exit: unknown): exit is ProgramExit {
  if (typeof exit !== "object" || exit === null) return false;
  const { status, stderr } = exit as { status?: unknown; stderr?: unknown };
  return typeof stderr === "string" && (status === null || typeof status === "number");
}

/**
 * The kind of a program's answer, or null when it succeeded. One with no status did not answer: it was cut or stopped (`network`), unless it could never run or printed more than it may (`refused`, {@link CANNOT_RUN}:
 * trying again re-runs the same failure). One that exited non-zero is classed by what it printed. PURE.
 * @param answer the program's answer
 * @param answer.status its exit status, null when it did not exit
 * @param answer.stderr what it printed on stderr
 */
export function programKindOf({ status, stderr }: ProgramExit): FailureKind | null {
  if (status === 0) return null;
  if (status === null) return CANNOT_RUN.test(stderr) ? "refused" : "network";
  const said = new Set(PROGRAM_SAYS.filter(([, says]) => says.test(stderr)).map(([kind]) => kind));
  return KIND_ORDER.find((kind) => said.has(kind)) ?? "refused";
}

/** The services the client calls. */
export type OutsideService = CallService;

/** How a service is named where a person reads it. */
const SERVICE_NAMES: Readonly<Record<OutsideService, string>> = { linear: "Linear", github: "GitHub", herdr: "herdr" };

/**
 * How long one attempt of a call to each service may take, in ms. A fresh process reaches Linear in about 150 ms and the largest read the board makes answers in a few seconds; `gh` has always had 30 s, and so
 * has a herdr call (a start, which waits on Claude, names its own 90 s).
 */
export const ATTEMPT_MS: Readonly<Record<OutsideService, number>> = { linear: 10_000, github: 30_000, herdr: 30_000 };
/** The waits before the first, second and third retry of a failed call, in ms: a call is made at most four times. */
export const RETRY_WAITS_MS: readonly number[] = [200, 800, 2_000];
/** How many failed attempts in a row open a service's breaker. */
export const BREAKER_FAILURES = 10;
/** How long an open breaker refuses calls before it lets one through to see whether the service is back, in ms. */
export const BREAKER_OPEN_MS = 30_000;
const MS_PER_SECOND = 1_000;

/**
 * How long an outage of a service counts as one failed call in the call figure, in ms (A11-345). A call that fails while an outage that another call began is younger than this is the same outage, and is only
 * observed: a host that loses its network for a minute or two is one failed call, not one for each call the board made into it. Past this, every failed call is counted again, as before, so a service that
 * stays down reads as failing.
 */
export const OUTAGE_COUNTED_ONCE_MS = 5 * 60_000;

/** The error a call fails with when its service's breaker is open: the service is unavailable, and it is not asked. Transient ({@link isTransient}). */
export class ServiceUnavailable extends Error {
  readonly service: OutsideService;
  /** When the breaker lets a call through again, in ms since the epoch. */
  readonly until: number;
  constructor(service: OutsideService, failures: number, until: number) {
    super(`${SERVICE_NAMES[service]} is unavailable: ${failures} calls in a row failed, so it is not asked again until ${new Date(until).toISOString()}`);
    this.name = "ServiceUnavailable";
    this.service = service;
    this.until = until;
  }
}

/**
 * The error an attempt that ran past its time fails with: a `network` failure.
 * @param service the service the attempt calls
 * @param ms how long the attempt was allowed, in ms
 */
const attemptTimedOut = (service: OutsideService, ms: number): Error => Object.assign(new Error(`${SERVICE_NAMES[service]} did not answer within ${ms / MS_PER_SECOND} s`), { name: "TimeoutError" });

/**
 * What one attempt came to, for a caller that keeps its own record of attempts: whether it failed, why and of what kind (null when it did not), whether it threw, and the wait before the next attempt (null when
 * there is none).
 */
export type AttemptOutcome = Readonly<{ failed: boolean; failure: unknown; kind: FailureKind | null; threw: boolean; retryInMs: number | null }>;

/** How a call reads its answer: the status of an answer that was not thrown, and what to do with an answer that is let go because the call is tried again. */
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
   * The call is made once: a write a second try could repeat (a comment GitHub posted before its answer was lost, a workflow dispatched twice). The breaker still refuses it and the figure still counts it; a
   * failure is the caller's at once.
   */
  once?: boolean;
  /** Told of every attempt as it ends. */
  onAttempt?: (outcome: AttemptOutcome) => void;
}>;

/** One call to `service`: `attempt` is run with a signal that aborts at the attempt's time, and is run again as {@link failureKindOf} says. */
export type OutsideCall = <T>(service: OutsideService, attempt: (signal: AbortSignal) => Promise<T>, options?: CallOptions<T>) => Promise<T>;

export type OutsideClient = Readonly<{ call: OutsideCall }>;

/** The seams of the client: the ledger the call figure is counted in, the clock, the wait between attempts, and the times, which a test shortens. */
export type OutsideClientDeps = Readonly<{
  ledger?: CallLedger;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  attemptMs?: Readonly<Record<OutsideService, number>>;
  retryWaitsMs?: readonly number[];
  breakerFailures?: number;
  breakerOpenMs?: number;
  outageCountedOnceMs?: number;
  writes?: PersonWrites;
}>;

/** A service's circuit breaker: whether it refuses a call now, and what an attempt came to. */
type Breaker = Readonly<{
  /** The refusal for a call at this moment, or null when the call may be made. */
  refusal: () => ServiceUnavailable | null;
  /** Notes an attempt: a failure a retry could get past adds to the failures in a row, and anything else (an answer, or a refusal, which is the service answering) clears them. */
  note: (kind: FailureKind | null) => void;
}>;

/**
 * A service's outage, as the call figure counts it: it begins when a call that is counted fails for good on a failure a retry could have got past, and ends at the service's next answer.
 */
type Outage = Readonly<{
  /** Whether an outage is going on now that began under {@link OUTAGE_COUNTED_ONCE_MS} ago: a call that fails in it is the failure already counted. */
  brief: () => boolean;
  /** A counted call whose first attempt failed at `firstFailedAt` has failed for good: the outage begins then, unless one is going on. */
  begin: (firstFailedAt: number) => void;
  /** The service answered: the outage is over. */
  end: () => void;
}>;

/** What an attempt came to: its answer, or what failed it (a throw, or an answer whose status the rule classes as failed), and that failure's kind. */
type Tried<T> = Readonly<{ value?: T; failure: unknown; kind: FailureKind | null; threw: boolean }>;

/** Whether a failure of `kind` is the service failing (the network, a 5xx, a 429, an open breaker), not the service answering (an answer, or a refusal such as a 401). PURE. */
const isServiceFailing = (kind: FailureKind | null): boolean => kind !== null && kind !== "refused";

/**
 * The client. A call whose breaker is open fails at once with {@link ServiceUnavailable}, and is neither made nor counted, unless it is a Linear call of a person's write, which is tried once: background reads that failed
 * must not refuse it. A call to Linear outside a person's write waits while one is under way (HEY-272, `person-writes.ts`). Otherwise each attempt is cut at the service's {@link ATTEMPT_MS}; a failure of a kind
 * in {@link RETRIED} is tried again after a wait that grows ({@link RETRY_WAITS_MS}), up to three times, and any other failure is the caller's at once. The last answer, or the last throw, is the caller's: an
 * answer whose status failed it after the last try is returned, for the caller to read as it reads any answer. The call is counted once in the ledger when it ends, as failed only when it failed for good
 * (A11-345: a host that loses its network for half a minute fails one call four times, and that is one failed call; a stale connection that times out once and is answered on a new one is no failed call at all);
 * every attempt that is tried again is only observed, so the ledger still learns that the service fails and answers again (A11-399). A call that starts while a brief outage goes on, and fails, is only observed
 * too: the outage is counted once ({@link OUTAGE_COUNTED_ONCE_MS}).
 * A refusal after failed attempts moves no last-call time, because the last failed attempt was already observed.
 * @param deps the seams of the client, each defaulting to the board's own
 */
export function createOutsideClient(deps: OutsideClientDeps = {}): OutsideClient {
  const { ledger = callOutcomes, now = Date.now, sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }), attemptMs = ATTEMPT_MS, retryWaitsMs = RETRY_WAITS_MS,
    breakerFailures = BREAKER_FAILURES, breakerOpenMs = BREAKER_OPEN_MS, outageCountedOnceMs = OUTAGE_COUNTED_ONCE_MS, writes = boardWrites } = deps;
  const env: CallEnv = { ledger, now, sleep, attemptMs, retryWaitsMs, writes, breakerOf: breakersOf(breakerFailures, breakerOpenMs, now), outageOf: outagesOf(outageCountedOnceMs, now) };
  return { call: (service, attempt, options = {}) => callService(env, { service, attempt, options }) };
}

type CallEnv = Readonly<{
  ledger: CallLedger;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  attemptMs: Readonly<Record<OutsideService, number>>;
  retryWaitsMs: readonly number[];
  writes: PersonWrites;
  breakerOf: (service: OutsideService) => Breaker;
  outageOf: (service: OutsideService) => Outage;
}>;

type FirstFailure = { at: number | null };

type Round<T> = Readonly<{ done: true; value: T }> | Readonly<{ done: false }>;

type AttemptState<T> = Readonly<{
  env: CallEnv;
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

async function callService<T>(env: CallEnv, request: Readonly<{ service: OutsideService; attempt: (signal: AbortSignal) => Promise<T>; options: CallOptions<T> }>): Promise<T> {
  const watch = watchCall(request.service);
  const answered = request.service === "linear" ? trackerCall() : undefined;
  try {
    return await attemptedUntilSettled({ env, watch, service: request.service }, request.attempt, request.options);
  } finally {
    watch.ended();
    answered?.();
  }
}

async function attemptedUntilSettled<T>(to: Readonly<{ env: CallEnv; watch: WatchedCall; service: OutsideService }>, attempt: (signal: AbortSignal) => Promise<T>, options: CallOptions<T>): Promise<T> {
  const { env, watch, service } = to;
  const breaker = env.breakerOf(service);
  const outage = env.outageOf(service);
  const first: FirstFailure = { at: null };
  const base = { env, watch, service, breaker, outage, brief: outage.brief(), first, attempt, options };
  for (let tries = 0; ; tries += 1) {
    const round = await attemptRound({ ...base, tries });
    if (round.done) return round.value;
  }
}

async function attemptRound<T>(round: AttemptState<T>): Promise<Round<T>> {
  const { refusal, probe } = await admission({ writes: round.env.writes, service: round.service, breaker: round.breaker });
  if (refusal !== null) {
    refusedPartWay(round, refusal);
    throw refusal;
  }
  const tried = await tryOnce({ service: round.service, ms: round.options.attemptMs ?? round.env.attemptMs[round.service], attempt: round.attempt, options: round.options });
  return settleAttempt(round, { tried, once: probe || round.options.once });
}

function refusedPartWay<T>(round: AttemptState<T>, refusal: ServiceUnavailable): void {
  round.watch.tried(refusal);
  if (round.tries === 0 || round.brief) return;
  round.env.ledger.count(round.service, true);
  round.outage.begin(round.first.at ?? round.env.now());
}

async function settleAttempt<T>(round: AttemptState<T>, settled: Readonly<{ tried: Tried<T>; once: boolean | undefined }>): Promise<Round<T>> {
  const { tried } = settled;
  const retry = recordAttempt(round, settled);
  tellAttempt({ onAttempt: round.options.onAttempt, tried, failed: tried.failure !== null, retry, waits: round.env.retryWaitsMs, tries: round.tries });
  if (!retry && tried.threw) throw tried.failure;
  if (!retry) return { done: true, value: tried.value as T };
  if (!tried.threw) await round.options.release?.(tried.value as T).catch(() => undefined);
  await round.env.sleep(round.env.retryWaitsMs[round.tries]);
  return { done: false };
}

function recordAttempt<T>(round: AttemptState<T>, settled: Readonly<{ tried: Tried<T>; once: boolean | undefined }>): boolean {
  const { tried, once } = settled;
  const { first } = round;
  round.watch.tried(tried.failure);
  if (tried.failure !== null) first.at ??= round.env.now();
  round.breaker.note(tried.kind);
  if (!isServiceFailing(tried.kind)) round.outage.end();
  const retry = willRetry({ kind: tried.kind, once, tries: round.tries, waits: round.env.retryWaitsMs });
  if (retry) round.env.ledger.observe(round.service, tried.failure !== null);
  else endedCall(round, tried);
  return retry;
}

function endedCall<T>(round: AttemptState<T>, ended: Pick<Tried<T>, "failure" | "kind">): void {
  const failed = ended.failure !== null;
  const outageGoesOn = failed && isServiceFailing(ended.kind);
  if (outageGoesOn && round.brief) {
    round.env.ledger.observe(round.service, true);
    return;
  }
  round.env.ledger.record(round.service, failed);
  if (outageGoesOn) round.outage.begin(round.first.at ?? round.env.now());
}

function breakersOf(limit: number, openMs: number, now: () => number): (service: OutsideService) => Breaker {
  const breakers = new Map<OutsideService, Breaker>();
  return (service) => breakers.get(service) ?? breakers.set(service, breakerFor({ service, limit, openMs, now })).get(service) as Breaker;
}

function outagesOf(countedOnceMs: number, now: () => number): (service: OutsideService) => Outage {
  const outages = new Map<OutsideService, Outage>();
  return (service) => outages.get(service) ?? outages.set(service, outageFor(countedOnceMs, now)).get(service) as Outage;
}

/**
 * Whether an attempt may be made, once it may start: a call to Linear waits its turn behind a person's writes, and one a person's write makes through an open breaker is a `probe`, tried once (HEY-272).
 * @param attempt what is about to be made
 * @param attempt.writes the person's writes under way
 * @param attempt.service the service it calls
 * @param attempt.breaker that service's breaker
 */
async function admission({ writes, service, breaker }: { writes: PersonWrites; service: OutsideService; breaker: Breaker }): Promise<{ refusal: ServiceUnavailable | null; probe: boolean }> {
  if (service === "linear") await writes.turn();
  const refusal = breaker.refusal();
  const probe = refusal !== null && service === "linear" && writes.ahead();
  return { refusal: probe ? null : refusal, probe };
}

/**
 * Whether a failed attempt of `kind` is tried again within this call: its kind is one a later attempt can get past ({@link RETRIED}), the call is not a write made once, and a wait remains. PURE.
 * @param retry what decides the retry
 * @param retry.kind the failed attempt's kind, `null` for an answer that did not fail
 * @param retry.once whether the call is made once, a write a second try could repeat
 * @param retry.tries how many attempts have been made, counting this one
 * @param retry.waits the waits before the retries, by attempt number
 */
function willRetry({ kind, once, tries, waits }: { kind: FailureKind | null; once: boolean | undefined; tries: number; waits: readonly number[]; }): boolean {
  return once !== true && kind !== null && RETRIED.has(kind) && tries < waits.length;
}

/**
 * Tells `onAttempt`, when the call gave one, what this attempt came to and the wait before the next attempt (`null` when the call ends here).
 * @param told what is told
 * @param told.onAttempt the caller's seam, when it gave one
 * @param told.tried what the attempt came to
 * @param told.failed whether the attempt failed
 * @param told.retry whether the attempt is tried again
 * @param told.waits the waits before the retries, by attempt number
 * @param told.tries how many attempts have been made, counting this one
 */
function tellAttempt<T>({ onAttempt, tried, failed, retry, waits, tries }: { onAttempt: CallOptions<T>["onAttempt"]; tried: Tried<T>; failed: boolean; retry: boolean; waits: readonly number[]; tries: number; }): void {
  onAttempt?.({ failed, failure: tried.failure, kind: tried.kind, threw: tried.threw, retryInMs: retry ? waits[tries] : null });
}

async function tryOnce<T>(to: Readonly<{ service: OutsideService; ms: number; attempt: (signal: AbortSignal) => Promise<T>; options: CallOptions<T> }>): Promise<Tried<T>> {
  try {
    const value = await cut(to.service, to.ms, to.attempt);
    return triedAnswer(to.service, value, to.options);
  } catch (err) {
    return { failure: err, kind: failureKindOf(err), threw: true };
  }
}

function triedAnswer<T>(service: OutsideService, value: T, options: CallOptions<T>): Tried<T> {
  const failure = answerFailure(service, value, options);
  const kind = failure === null ? null : failureKindOf(failure);
  return kind === null || kind === "refused" ? { value, failure: null, kind: null, threw: false } : { value, failure, kind, threw: false };
}

/**
 * Runs `attempt` once, cut at `ms`: it fails even where `attempt` ignores the abort, so a connection that went silent never holds the caller.
 * @param service the service the attempt calls
 * @param ms how long the attempt may take, in ms
 * @param attempt the attempt to run, given the signal that aborts it
 */
async function cut<T>(service: OutsideService, ms: number, attempt: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(attemptTimedOut(service, ms)); }, ms);
  });
  try {
    return await Promise.race([attempt(controller.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The failure an answer that was not thrown carries, as an error the rule classes: its HTTP status, or its program's exit when that did not succeed. Null for an answer that names neither. PURE.
 * @param service the service that answered
 * @param value the answer an attempt came to
 * @param options how the call reads its answer
 */
function answerFailure<T>(service: OutsideService, value: T, options: CallOptions<T>): Error | null {
  const status = options.statusOf?.(value);
  if (status !== undefined) return Object.assign(new Error(`${SERVICE_NAMES[service]} answered ${status}`), { status });
  const exit = options.exitOf?.(value);
  if (exit === undefined || exit.status === 0) return null;
  return Object.assign(new Error(`${SERVICE_NAMES[service]}: ${exit.stderr.trim().split("\n")[0] || `exit ${exit.status}`}`), { exit });
}

function outageFor(countedOnceMs: number, now: () => number): Outage {
  let began: number | null = null;
  return {
    brief: () => began !== null && now() - began < countedOnceMs,
    begin: (firstFailedAt) => { began ??= firstFailedAt; },
    end: () => { began = null; },
  };
}

/**
 * A breaker that opens after `limit` failed attempts in a row and refuses calls for `openMs`; the first call after that goes through, and opens it again at once if it fails too.
 * @param to the service the breaker guards, how many failed attempts in a row open it, how long an open breaker refuses calls in ms, and the clock the breaker reads, in ms since the epoch
 */
function breakerFor(to: Readonly<{ service: OutsideService; limit: number; openMs: number; now: () => number }>): Breaker {
  const { service, limit, openMs, now } = to;
  let failures = 0;
  let openUntil = 0;
  return {
    refusal: () => (failures >= limit && now() < openUntil ? new ServiceUnavailable(service, failures, openUntil) : null),
    note: (kind) => {
      failures = kind !== null && RETRIED.has(kind) ? failures + 1 : 0;
      if (failures >= limit) openUntil = now() + openMs;
    },
  };
}

/** The programs that are calls to a service, by name: `gh` calls GitHub, and `herdr` calls this host's herdr server. */
const PROGRAM_SERVICES: ReadonlyMap<string, OutsideService> = new Map([["gh", "github"], ["herdr", "herdr"]]);

/**
 * Counts a finished program into `ledger` when it is `gh` or `herdr` ({@link PROGRAM_SERVICES}), by the one rule: a failure is an answer {@link programKindOf} classes as a kind another try could get past (it
 * could not start, was cut, or printed that the network or the service failed it), and a refusal (`gh pr checks` while checks are pending, a 404, herdr's `agent_not_found`) is the service answering. Any other
 * program is not a call to a service. A call the client made is counted by the client, once, and not here (`ExecOptions.countedByCaller`).
 * @param file the path of the program that finished
 * @param answer what the program answered
 * @param ledger the ledger the call is counted in
 */
export function countProgram(file: string, answer: ProgramExit, ledger: CallLedger = callOutcomes): void {
  const service = PROGRAM_SERVICES.get(basename(file));
  if (service === undefined) return;
  const kind = programKindOf(answer);
  ledger.record(service, kind !== null && RETRIED.has(kind));
}

/** This thread's client, which counts into this thread's ledger: one breaker per service for the whole thread. */
export const outsideClient: OutsideClient = createOutsideClient();
