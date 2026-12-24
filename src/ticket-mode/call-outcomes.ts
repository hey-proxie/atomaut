// @ts-check
import { rollingCount, type RollingCount } from "./rolling-count.ts";

/**
 * `linear` counts the tracker plugin's calls, whichever plugin that is, and `github` the code host's `gh` calls that loop runners make, by the outside client the loader hands each.
 * `github` also counts every other `gh` program and `herdr` every other `herdr` program, however they run. Counting sits at the seams, so no call site changes, and a call that no seam sees is not counted.
 */
export type CallService = "linear" | "github" | "herdr";
export const CALL_SERVICES: readonly CallService[] = ["linear", "github", "herdr"];
/** How far back the figure looks, in ms. */
export const CALL_WINDOW_MS = 3_600_000;

/**
 * One service's calls over the window: how many, how many failed, and the failures per 100 calls to one decimal place (0 when there were no calls).
 * A failure is a call that did not reach the service, or the service failed it: a `fetch` that threw, a 429 or a 5xx, or a `gh` that could not start, was cut at its limit, or exited non-zero with stderr naming the network or the service failing, as `programKindOf` in `outside-client.ts` reads it.
 * A `gh` that exits non-zero for plenty the service answered (a pending check, a 404) is not a sick board.
 */
export type CallFigure = Readonly<{ calls: number; failures: number; failuresPer100: number }>;
export type CallFigures = Readonly<Record<CallService, CallFigure>>;

/** When the last call to a service succeeded and when the last failed, in the ledger's clock: undefined for a kind that has not happened in the window (A11-399). */
export type LastCalls = Readonly<{ ok?: number; failed?: number }>;

/**
 * A ledger of calls. A call is counted once however often it is tried, as failed only when it failed for good, and each retry is only observed.
 */
export type CallLedger = Readonly<{
  /** Counts one call to `service`, and whether it failed. */
  record: (service: CallService, failed: boolean) => void;
  /** Notes that a call to `service` just succeeded or failed without counting it: an attempt that is tried again, or one inside an outage already counted. It moves {@link CallLedger.lastCalls} and nothing else (A11-345). */
  observe: (service: CallService, failed: boolean) => void;
  /** Counts one call to `service`, and whether it failed, without moving {@link CallLedger.lastCalls}: a call that ended with no attempt of its own, refused by the breaker after its last attempt was observed (A11-345). */
  count: (service: CallService, failed: boolean) => void;
  figures: () => CallFigures;
  /** When the last good and the last failed call to `service` were made, within the window. */
  lastCalls: (service: CallService) => LastCalls;
}>;

/**
 * The failures per 100 calls, to one decimal place. PURE.
 * @param failures the calls that failed
 * @param calls the calls made
 */
export const per100 = (failures: number, calls: number): number => (calls === 0 ? 0 : Math.round((failures / calls) * 1000) / 10);

/** A ledger of calls over the last CALL_WINDOW_MS as `now` says. */
export function createCallLedger(now: () => number = Date.now): CallLedger {
  const counts = countsByService(now);
  const last = lastByService();
  const ledger: CallLedger = {
    record: (service, failed) => recordCall({ ledger, service, failed }),
    observe: (service, failed) => (last[service][failed ? "failed" : "ok"] = now()),
    count: (service, failed) => countCall({ counts, service, failed }),
    lastCalls: (service) => lastCallsWithin(last[service], now),
    figures: () => figuresOf(counts),
  };
  return ledger;
}

function recordCall({ ledger, service, failed }: { ledger: CallLedger; service: CallService; failed: boolean }): void {
  ledger.count(service, failed);
  ledger.observe(service, failed);
}

function countCall({ counts, service, failed }: { counts: ServiceCounts; service: CallService; failed: boolean }): void {
  counts[service].calls.add();
  if (failed) counts[service].failures.add();
}

type ServiceCounts = Record<CallService, { calls: RollingCount; failures: RollingCount }>;

function countsByService(now: () => number): ServiceCounts {
  return Object.fromEntries(CALL_SERVICES.map((service) => [service, { calls: rollingCount(CALL_WINDOW_MS, now), failures: rollingCount(CALL_WINDOW_MS, now) }])) as ServiceCounts;
}

function lastByService(): Record<CallService, { ok?: number; failed?: number }> {
  return Object.fromEntries(CALL_SERVICES.map((service) => [service, {} as { ok?: number; failed?: number }])) as Record<CallService, { ok?: number; failed?: number }>;
}

function lastCallsWithin(last: { ok?: number; failed?: number }, now: () => number): LastCalls {
  return { ok: inWindowAt(last.ok, now), failed: inWindowAt(last.failed, now) };
}

function inWindowAt(at: number | undefined, now: () => number): number | undefined {
  return at !== undefined && at > now() - CALL_WINDOW_MS ? at : undefined;
}

function figuresOf(counts: ServiceCounts): CallFigures {
  return Object.fromEntries(CALL_SERVICES.map((service) => {
    const calls = counts[service].calls.total();
    const failures = counts[service].failures.total();
    return [service, { calls, failures, failuresPer100: per100(failures, calls) }];
  })) as CallFigures;
}

/**
 * This thread's ledger, which the seams count into and `/api/health` reads. Each thread counts its own calls, and the board thread's are the figure.
 */
export const callOutcomes: CallLedger = createCallLedger();

/**
 * Whether an HTTP status is the service failing the call: too many requests, or its own error. PURE.
 * @param status the HTTP status of the response
 */
export const statusFailed = (status: number): boolean => status === 429 || status >= 500;

/**
 * `fetchImpl` counting requests into `ledger`: every request as `as` when it is given, else each request to GitHub's API. A throw and a failing status are failures, and the answer, or the throw, is passed on
 * unchanged.
 */
export function countedFetch<F extends typeof fetch>(fetchImpl: F, ledger: CallLedger = callOutcomes, as?: CallService): F {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const service = as ?? serviceOfUrl(input);
    if (service === null) return fetchImpl(input, init);
    return countAttempt(ledger, service, () => fetchImpl(input, init));
  }) as F;
}

async function countAttempt(ledger: CallLedger, service: CallService, attempt: () => Promise<Response>): Promise<Response> {
  try {
    return recordStatus(ledger, service, await attempt());
  } catch (err) {
    ledger.record(service, true);
    throw err;
  }
}

function recordStatus(ledger: CallLedger, service: CallService, response: Response): Response {
  ledger.record(service, statusFailed(response.status));
  return response;
}

/**
 * The service a request's address names: GitHub's API, or null. The tracker's calls are counted by the fetch the loader gives it, not by address. PURE.
 * Only GitHub's API is counted by address, which the GitHub plugin never calls today.
 * @param input the request's address, as a string, a URL or a request
 */
export function serviceOfUrl(input: string | URL | Request): CallService | null {
  return hostnameOf(input) === "api.github.com" ? "github" : null;
}

function hostnameOf(input: string | URL | Request): string | undefined {
  try {
    return new URL(typeof input === "string" || input instanceof URL ? input : input.url).hostname;
  } catch {
    return undefined;
  }
}

/**
 * Every service's calls as one figure: the calls and the failures summed, and the failures per 100 worked out again from the sums (A11-436, the one failure figure `/api/health` serves). PURE.
 * @param figures each service's figure
 */
export function totalOf(figures: CallFigures): CallFigure {
  const calls = CALL_SERVICES.reduce((sum, service) => sum + figures[service].calls, 0);
  const failures = CALL_SERVICES.reduce((sum, service) => sum + figures[service].failures, 0);
  return { calls, failures, failuresPer100: per100(failures, calls) };
}

/**
 * Two threads' figures added together, the failures per 100 worked out again from the sums. PURE.
 * @param first the first thread's figures
 * @param second the second thread's figures
 */
export function addCallFigures(first: CallFigures, second: CallFigures): CallFigures {
  return Object.fromEntries(CALL_SERVICES.map((service) => {
    const calls = first[service].calls + second[service].calls;
    const failures = first[service].failures + second[service].failures;
    return [service, { calls, failures, failuresPer100: per100(failures, calls) }];
  })) as CallFigures;
}

/**
 * Whether `service`'s latest call within the window was a failure: a failure with no good call at or after it.
 * @param last the times of the last good and the last failed call to the service
 * @param last.ok the time of the last good call, undefined when there is none in the window
 * @param last.failed the time of the last failed call, undefined when there is none in the window
 */
const lastFailed = ({ ok, failed }: LastCalls): boolean => failed !== undefined && (ok === undefined || failed >= ok);

/**
 * Whether the board's own network calls work again after `crashedAt` (A11-399): some call to a service succeeded after it, and no service's latest call failed: herdr's too, since a start
 * that crashed on herdr not answering would crash again while it still does (A11-436). A service the board has not
 * called in the window is not failing. PURE.
 * @param ledger the ledger the calls are read from
 * @param crashedAt the time the board crashed, in the ledger's clock
 */
export function networkUpSince(ledger: CallLedger, crashedAt: number): boolean {
  const calls = CALL_SERVICES.map((service) => ledger.lastCalls(service));
  return calls.some(({ ok }) => ok !== undefined && ok > crashedAt) && !calls.some(lastFailed);
}
