/**
 * A call's wait, split into its parts (HEY-660). PURE.
 */
import type { CallerCall } from "../burst.types.ts";
import type { Part, ProcessRecord, RequestTimes, Span, Split } from "./parts.types.ts";

/** A call is late when `/api/host`, or the tool call that reads it, took over this. */
export const LATE_MS = 1000;
const HOST = "/api/host";

/** The kinds of call that read `/api/host`; a `ticket` read does not. */
const READS_HOST: ReadonlySet<CallerCall["kind"]> = new Set(["check_in", "host-read"]);

/** The split of one `call`, of `id` and `kind`, from the caller's clock and what its process wrote, its `record`. */
export function splitCall(call: CallerCall, record: ProcessRecord | null): Split {
  const { id, kind, sentMs, answeredMs, isGivenUp = false } = call;
  const callMs = answeredMs - sentMs;
  const requests = record?.requests ?? [];
  const span = requests.length === 0 ? null : requestSpan(requests, callMs);
  const hostReadMs = hostReadOf(requests, callMs);
  const isSlowCall = READS_HOST.has(kind) && callMs > LATE_MS;
  const isLate = isGivenUp || isSlowCall || (hostReadMs ?? 0) > LATE_MS;
  return { id, kind, isLate, hostReadMs, callMs, parts: partsOf(call, requests, span), span };
}

/** The host's time from the first of the `requests` made to the last one ended; one that never ended lasted `givenUpAfterMs`. */
function requestSpan(requests: readonly RequestTimes[], givenUpAfterMs: number): Span {
  const from = Math.min(...requests.map(({ createdAt }) => createdAt));
  return { from, to: Math.max(...requests.map((request) => endOf(request, request.createdAt + givenUpAfterMs))) };
}

/** A request's end, `endedAt`, or for one that never ended, `fallback`. */
function endOf({ endedAt }: RequestTimes, fallback: number): number {
  return endedAt ?? fallback;
}

/** How long the read of `/api/host` among the `requests` took, or null when there was none; an unended one lasted `callMs`. */
function hostReadOf(requests: readonly RequestTimes[], callMs: number): number | null {
  const host = requests.find(({ route }) => route === HOST);
  return host === undefined ? null : Math.round(endOf(host, host.createdAt + callMs) - host.createdAt);
}

/** Every part of the wait of the call that was ready after `readyMs`, sent at `sentMs` and answered at `answeredMs`, with its `requests` and their `span`. */
function partsOf({ readyMs, sentMs, answeredMs }: CallerCall, requests: readonly RequestTimes[], span: Span | null): Part[] {
  const callMs = answeredMs - sentMs;
  const connecting = { name: "connecting, and starting the tool", ms: readyMs };
  const outside = { name: "SSH transfer and the tool's own process", ms: callMs - (span === null ? 0 : span.to - span.from) };
  return longestByName([connecting, ...requests.flatMap((request) => requestParts(request, callMs)), outside]);
}

/** The parts of one `request` of `route`, from `createdAt` to `headersAt` to its end. One that never ended waited as long as the call, `callMs`. */
function requestParts(request: RequestTimes, callMs: number): Part[] {
  const { route, createdAt, headersAt } = request;
  const waiting = `waiting for the board's answer to ${route}`;
  if (headersAt === undefined) return [{ name: waiting, ms: endOf(request, createdAt + callMs) - createdAt }];
  return [{ name: waiting, ms: headersAt - createdAt }, { name: `reading the answer to ${route}`, ms: endOf(request, headersAt) - headersAt }];
}

/** The longest of the `parts` of each name, since the requests of one call wait side by side, longest first. */
function longestByName(parts: readonly Part[]): Part[] {
  const longest = new Map<string, number>();
  for (const { name, ms } of parts) longest.set(name, Math.max(ms, longest.get(name) ?? 0));
  return longest.entries().map(([name, ms]) => ({ name, ms: Math.round(ms) })).toArray().toSorted((a, b) => b.ms - a.ms);
}
