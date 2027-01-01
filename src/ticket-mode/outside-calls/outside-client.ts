// @ts-check
import { callOutcomes } from "./call-outcomes.ts";
import { githubOutages } from "./outage-lines.ts";
import type { CallEnvironment, OutsideClient, OutsideClientDependencies, OutsideService } from "./outside-client.types.ts";
import { BREAKER_FAILURES, BREAKER_OPEN_MS, breakersOf } from "./outside-client/breaker.ts";
import { callService } from "./outside-client/call-service.ts";
import { OUTAGE_COUNTED_ONCE_MS, outagesOf } from "./outside-client/outage.ts";
import { holdsByService } from "./outside-client/pool-holds.ts";
import { boardWrites } from "./person-writes.ts";

/**
 * How long one attempt of a call to each service may take, in ms. A fresh process reaches Linear in about 150 ms and the largest read the board makes answers in a few seconds; `gh` has always had 30 s, and so
 * has a herdr call (a start, which waits on Claude, names its own 90 s).
 */
export const ATTEMPT_MS: Readonly<Record<OutsideService, number>> = { linear: 10_000, github: 30_000, herdr: 30_000 };
/** The waits before the first, second and third retry of a failed call, in ms: a call is made at most four times. */
export const RETRY_WAITS_MS: readonly number[] = [200, 800, 2000];

/**
 * The client. A call whose breaker is open fails at once with {@link ServiceUnavailableError}, and is neither made nor counted, unless it is a Linear call of a person's write, which is tried once: background reads that failed
 * must not refuse it. A call to Linear outside a person's write waits while one is under way (HEY-272, `person-writes.ts`). Otherwise each attempt is cut at the service's {@link ATTEMPT_MS}; a failure of a kind
 * in {@link RETRIED} is tried again after a wait that grows ({@link RETRY_WAITS_MS}), up to three times, and any other failure is the caller's at once. The last answer, or the last throw, is the caller's: an
 * answer whose status failed it after the last try is returned, for the caller to read as it reads any answer. The call is counted once in the ledger when it ends, as failed only when it failed for good
 * (A11-345: a host that loses its network for half a minute fails one call four times, and that is one failed call; a stale connection that times out once and is answered on a new one is no failed call at all);
 * every attempt that is tried again is only observed, so the ledger still learns that the service fails and answers again (A11-399). A call that starts while a brief outage goes on, and fails, is only observed
 * too: the outage is counted once ({@link OUTAGE_COUNTED_ONCE_MS}).
 * A limit a service answers for one of its allowances ({@link CallOptions.pool}) holds that allowance alone until it returns (HEY-692, `pool-holds.ts`): the call is not tried again and adds nothing to the breaker.
 * A refusal after failed attempts moves no last-call time, because the last failed attempt was already observed.
 * @param dependencies the seams of the client, each defaulting to the board's own
 */
export function createOutsideClient(dependencies: OutsideClientDependencies = {}): OutsideClient {
  const { ledger = callOutcomes, now = Date.now, sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }), attemptMs = ATTEMPT_MS, retryWaitsMs = RETRY_WAITS_MS,
    breakerFailures = BREAKER_FAILURES, breakerOpenMs = BREAKER_OPEN_MS, outageCountedOnceMs = OUTAGE_COUNTED_ONCE_MS, writes = boardWrites, outages } = dependencies;
  const environment: CallEnvironment = { ledger, now, sleep, attemptMs, retryWaitsMs, writes, outages, breakerOf: breakersOf(breakerFailures, breakerOpenMs, now), holdsOf: holdsByService(now), outageOf: outagesOf(outageCountedOnceMs, now) };
  return { call: (service, attempt, options = {}) => callService(environment, { service, attempt, options }) };
}

/** This thread's client, which counts into this thread's ledger: one breaker per service for the whole thread. */
export const outsideClient: OutsideClient = createOutsideClient({ outages: githubOutages });
