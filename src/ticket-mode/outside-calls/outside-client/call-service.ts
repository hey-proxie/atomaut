// @ts-check
/** module: one call, attempt after attempt: whether each may be made, whether it is tried again, and how it is counted */
import { watchCall } from "../../accepted-writes/scope.ts";
import type { Admission, AdmissionCheck, AttemptedTo, AttemptFunction, AttemptState, CallEnvironment, CallOptions, CallRequest, FailureKind, FirstFailure, RetryDecision, Round, Settled, Tried } from "../outside-client.types.ts";
import { trackerCall } from "../tracker-wait.ts";
import { failureOf, tellAttempt, tryOnce } from "./attempt.ts";
import { isServiceFailing, RETRIED } from "./failure-kind.ts";
import type { ServiceUnavailableError } from "./service-unavailable.ts";

export async function callService<T>(environment: CallEnvironment, request: CallRequest<T>): Promise<T> {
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

function refusedPartWay<T>(round: AttemptState<T>, refusal: ServiceUnavailableError): void {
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
