// @ts-check
import { basename } from "node:path";
import { watchCall } from "../accepted-writes/scope.ts";
import { boardWrites } from "./person-writes.ts";
import { callOutcomes } from "./call-outcomes.ts";
import { githubOutages, readRefusalWords, writeRefusalWords } from "./outage-lines.ts";
import type { CallLedger } from "./call-outcomes.types.ts";
import type { FailureKind, ProgramExit, OutsideService, CallOptions, OutsideClient, OutsideClientDependencies, Breaker, Outage, Tried, CallEnvironment, FirstFailure, Round, AttemptState, CallRequest, AttemptedTo, AttemptFunction, Settled, AttemptTold, OnceRequest, ErrorCause, ErrorFields, ExitFields, Admission, RetryDecision, BreakerSettings, AdmissionCheck, Clock, BreakerOf, OutageOf } from "./outside-client.types.ts";
import { trackerCall } from "./tracker-wait.ts";

const NETWORK_ERROR_NAMES = new Set(["AbortError", "TimeoutError"]);
const NETWORK_ERROR_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND", "EPIPE"]);
/** undici's own codes (`UND_ERR_HEADERS_TIMEOUT`, `UND_ERR_SOCKET`, ...) start with this. */
const UNDICI_CODE_PREFIX = "UND_ERR_";
const TOO_MANY_REQUESTS = 429;
const SERVER_ERRORS = { from: 500, to: 599 } as const;

/** What `gh` prints when the network failed the call, when GitHub failed it, and when GitHub asked to be called later. Anything else a `gh` that exited non-zero printed is GitHub answering the request. */
const PROGRAM_SAYS: readonly (readonly [FailureKind, RegExp])[] = [
  ["network", /timed? ?out|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|connection (?:reset|refused)|unexpected EOF|TLS|no such host|dial tcp/i],
  ["server", /\bHTTP 5\d\d\b|temporarily unavailable/i],
  ["rate-limit", /\bHTTP 429\b|rate limit/i],
];

/** What a program that never answered says when no try can get past it: it is not installed or not runnable, its arguments are too long, or it printed more than it may. */
const CANNOT_RUN = /\b(?:ENOENT|EACCES|E2BIG|ENOBUFS)\b/;

/**
 * `err` and the error it names as its `cause`, one level down: Node's `fetch` throws `TypeError("fetch failed")` and puts the reason in the cause. PURE.
 * @param error the error to read, with its cause
 */
export const withCause = (error: unknown): unknown[] => [error, (error as ErrorCause | undefined)?.cause];

/**
 * What a call ends with: null when it answers, else the error it fails with.
 * @param call the call to wait for
 */
const failureOf = async (call: Promise<unknown> | undefined): Promise<unknown> => {
  try {
    await call;
    return null;
  } catch (error: unknown) {
    return error;
  }
};

/** Which kind wins when an error and its cause are of different kinds: a transient one first, then a 429, then a refusal. */
const KIND_ORDER: readonly FailureKind[] = ["unavailable", "network", "server", "rate-limit", "refused"];

/** The kinds the client tries again within a call: a later attempt can get past each. A breaker's refusal is not tried again within the call: the breaker is what stops the next try. */
const RETRIED: ReadonlySet<FailureKind> = new Set(["network", "server", "rate-limit"]);

/**
 * Whether a failure is transient: the network, the service failing, or a service the breaker holds off for now. A run that crashed on one is started again by itself (`crash-retry.ts`), and a tracker write that
 * failed on one is tried again later (`attach-retry.ts`). A 429 is the service answering, and a caller that waits for it says so itself (`result-write-retry.ts`). PURE.
 * @param error the error a call failed with
 */
export const isTransient = (error: unknown): boolean => ["network", "server", "unavailable"].includes(failureKindOf(error));

/**
 * THE ONE RULE for what a failure of an outside call is ({@link FailureKind}). It reads the error and its cause: their type, their `code`, the numeric `status` a service's answer carries (an error a client
 * throws with the status on it, or `{ status }` for an answer that was not thrown), and the `exit` of a program that calls a service ({@link programKindOf}, the one place a program's stderr is read), never an
 * error's message text. Where the error and its cause differ, the kind earliest in {@link KIND_ORDER} wins, so an error
 * that is transient on either level is transient, as the plan attach's rule always read it (A11-216). PURE.
 * @param error the error a call failed with, read with its cause
 */
export function failureKindOf(error: unknown): FailureKind {
  const kinds = new Set(withCause(error).map(kindOfOne));
  return KIND_ORDER.find((kind) => kinds.has(kind)) ?? "refused";
}

/**
 * The kind of one error, not its cause. PURE.
 * @param error the error, read without its cause
 */
function kindOfOne(error: unknown): FailureKind {
  if (error instanceof ServiceUnavailable) return "unavailable";
  if (error instanceof TypeError && error.message === "fetch failed") return "network";
  const { name, code, status, exit } = (error ?? {}) as ErrorFields;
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
  const { status, stderr } = exit as ExitFields;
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
    super(readRefusalWords(SERVICE_NAMES[service], failures, until));
    this.name = "ServiceUnavailable";
    this.service = service;
    this.until = until;
  }
}

/** {@link ServiceUnavailable} for a read, from the `service`, the `failures` in a row and when a call is let through again (`until`). PURE. */
const unavailable = (service: OutsideService, failures: number, until: number): ServiceUnavailable => new ServiceUnavailable(service, failures, until);

/** {@link ServiceUnavailable} for a write to GitHub, whose words say it was not made (HEY-503): the `service`, the `failures` in a row and when a call is let through again (`until`). PURE. */
const writeNotMade = (service: OutsideService, failures: number, until: number): ServiceUnavailable =>
  Object.assign(new ServiceUnavailable(service, failures, until), { message: writeRefusalWords(SERVICE_NAMES[service], failures) });

/**
 * The error an attempt that ran past its time fails with: a `network` failure.
 * @param service the service the attempt calls
 * @param ms how long the attempt was allowed, in ms
 */
const attemptTimedOut = (service: OutsideService, ms: number): Error => new DOMException(`${SERVICE_NAMES[service]} did not answer within ${ms / MS_PER_SECOND} s`, "TimeoutError");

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
 * @param dependencies the seams of the client, each defaulting to the board's own
 */
export function createOutsideClient(dependencies: OutsideClientDependencies = {}): OutsideClient {
  const { ledger = callOutcomes, now = Date.now, sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }), attemptMs = ATTEMPT_MS, retryWaitsMs = RETRY_WAITS_MS,
    breakerFailures = BREAKER_FAILURES, breakerOpenMs = BREAKER_OPEN_MS, outageCountedOnceMs = OUTAGE_COUNTED_ONCE_MS, writes = boardWrites, outages } = dependencies;
  const environment: CallEnvironment = { ledger, now, sleep, attemptMs, retryWaitsMs, writes, outages, breakerOf: breakersOf(breakerFailures, breakerOpenMs, now), outageOf: outagesOf(outageCountedOnceMs, now) };
  return { call: (service, attempt, options = {}) => callService(environment, { service, attempt, options }) };
}

async function callService<T>(environment: CallEnvironment, request: CallRequest<T>): Promise<T> {
  const watch = watchCall(request.service);
  const answered = request.service === "linear" ? trackerCall() : undefined;
  try {
    return await attemptedUntilSettled({ env: environment, watch, service: request.service }, request.attempt, request.options);
  } finally {
    watch.ended();
    answered?.();
  }
}

async function attemptedUntilSettled<T>(to: AttemptedTo, attempt: AttemptFunction<T>, options: CallOptions<T>): Promise<T> {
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
  const { refusal, probe } = await admission({ writes: round.env.writes, service: round.service, breaker: round.breaker, isWrite: isGitHubWrite(round) });
  if (refusal !== null) {
    refusedPartWay(round, refusal);
    throw refusal;
  }
  const tried = await tryOnce({ service: round.service, ms: round.options.attemptMs ?? round.env.attemptMs[round.service], attempt: round.attempt, options: round.options });
  return settleAttempt(round, { tried, once: probe || round.options.once });
}

/** Whether a call of `service` with these `options` writes to GitHub: the GitHub plugin makes once every call that does not only read. PURE. */
const isGitHubWrite = <T>({ service, options }: AttemptState<T>): boolean => service === "github" && options.once === true;

function refusedPartWay<T>(round: AttemptState<T>, refusal: ServiceUnavailable): void {
  round.env.outages?.refused(round.service, { isWrite: isGitHubWrite(round) });
  round.watch.tried(refusal);
  if (round.tries === 0 || round.brief) return;
  round.env.ledger.count(round.service, true);
  round.outage.begin(round.first.at ?? round.env.now());
}

async function settleAttempt<T>(round: AttemptState<T>, settled: Settled<T>): Promise<Round<T>> {
  const { tried } = settled;
  const isRetry = willRetryAfterRecording(round, settled);
  tellAttempt({ onAttempt: round.options.onAttempt, tried, failed: tried.failure !== null, retry: isRetry, waits: round.env.retryWaitsMs, tries: round.tries });
  if (!isRetry && tried.threw) throw tried.failure;
  if (!isRetry) return { done: true, value: tried.value as T };
  if (!tried.threw) await failureOf(round.options.release?.(tried.value as T));
  await round.env.sleep(round.env.retryWaitsMs[round.tries]);
  return { done: false };
}

function willRetryAfterRecording<T>(round: AttemptState<T>, settled: Settled<T>): boolean {
  const { tried, once } = settled;
  const { first } = round;
  round.watch.tried(tried.failure);
  if (tried.failure !== null) first.at ??= round.env.now();
  noteAttempt(round, tried.kind);
  if (!isServiceFailing(tried.kind)) round.outage.end();
  const isRetry = willRetry({ kind: tried.kind, once, tries: round.tries, waits: round.env.retryWaitsMs });
  if (isRetry) round.env.ledger.observe(round.service, tried.failure !== null);
  else endedCall(round, tried);
  return isRetry;
}

/** Notes the attempt's `kind` in the `breaker`, then tells the outage lines of `env` what the breaker of `service` says: the note is made whether or not anyone is told. */
function noteAttempt<T>({ breaker, env, service }: AttemptState<T>, kind: FailureKind | null): void {
  const state = breaker.note(kind);
  env.outages?.noted(service, state);
}

function endedCall<T>(round: AttemptState<T>, ended: Pick<Tried<T>, "failure" | "kind">): void {
  const isFailed = ended.failure !== null;
  const isOutageGoesOn = isFailed && isServiceFailing(ended.kind);
  if (isOutageGoesOn && round.brief) {
    round.env.ledger.observe(round.service, true);
    return;
  }
  round.env.ledger.record(round.service, isFailed);
  if (isOutageGoesOn) round.outage.begin(round.first.at ?? round.env.now());
}

function breakersOf(limit: number, openMs: number, now: Clock): BreakerOf {
  const breakers = new Map<OutsideService, Breaker>();
  return (service) => breakers.get(service) ?? breakers.set(service, breakerFor({ service, limit, openMs, now })).get(service) as Breaker;
}

function outagesOf(countedOnceMs: number, now: Clock): OutageOf {
  const outages = new Map<OutsideService, Outage>();
  return (service) => outages.get(service) ?? outages.set(service, outageFor(countedOnceMs, now)).get(service) as Outage;
}

/**
 * Whether an attempt may be made, once it may start: a call to Linear waits its turn behind a person's writes, and one a person's write makes through an open breaker is a `probe`, tried once (HEY-272).
 * @param attempt what is about to be made
 * @param attempt.writes the person's writes under way
 * @param attempt.service the service it calls
 * @param attempt.breaker that service's breaker
 * @param attempt.isWrite whether it is a write to GitHub, which its refusal says was not made
 */
async function admission({ writes, service, breaker, isWrite }: AdmissionCheck): Promise<Admission> {
  if (service === "linear") await writes.turn();
  const refusal = breaker.refusal(isWrite);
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
function willRetry({ kind, once, tries, waits }: RetryDecision): boolean {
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
function tellAttempt<T>({ onAttempt, tried, failed, retry, waits, tries }: AttemptTold<T>): void {
  onAttempt?.({ failed, failure: tried.failure, kind: tried.kind, threw: tried.threw, retryInMs: retry ? waits[tries] : null });
}

async function tryOnce<T>(to: OnceRequest<T>): Promise<Tried<T>> {
  try {
    const value = await cut(to.service, to.ms, to.attempt);
    return triedAnswer(to.service, value, to.options);
  } catch (error) {
    return { failure: error, kind: failureKindOf(error), threw: true };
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
async function cut<T>(service: OutsideService, ms: number, attempt: AttemptFunction<T>): Promise<T> {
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
  return Object.assign(new Error(`${SERVICE_NAMES[service]}: ${exit.stderr.trim().split("\n", 1)[0] || `exit ${exit.status}`}`), { exit });
}

function outageFor(countedOnceMs: number, now: Clock): Outage {
  let began: number | null = null;
  return {
    brief: () => began !== null && now() - began < countedOnceMs,
    begin: (firstFailedAt) => { began ??= firstFailedAt; },
    end: () => { began = null; },
  };
}

/**
 * A breaker that opens after `limit` failed attempts in a row and refuses calls for `openMs`; the first call after that goes through, and opens it again at once if it fails too.
 * @param to the service the breaker guards, and when it opens
 * @param to.service the service the breaker guards
 * @param to.limit how many failed attempts in a row open it
 * @param to.openMs how long an open breaker refuses calls, in ms
 * @param to.now the clock the breaker reads, in ms since the epoch
 */
function breakerFor({ service, limit, openMs, now }: Readonly<BreakerSettings>): Breaker {
  let failures = 0;
  let openUntil = 0;
  return {
    refusal: (isWrite) => (failures >= limit && now() < openUntil ? (isWrite ? writeNotMade : unavailable)(service, failures, openUntil) : null),
    note: (kind) => {
      failures = kind !== null && RETRIED.has(kind) ? failures + 1 : 0;
      if (failures >= limit) openUntil = now() + openMs;
      return { failures, isOpen: failures >= limit, retryMs: openMs };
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
export const outsideClient: OutsideClient = createOutsideClient({ outages: githubOutages });
