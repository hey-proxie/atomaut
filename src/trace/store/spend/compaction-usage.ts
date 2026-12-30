/**
 * The usage of the call that wrote a compaction's summary, joined from the exporter's `api_request` lines.
 */
import type { Tokens } from "../../../ticket-mode/outcomes/index.types.ts";
import { costOf } from "../../../ticket-mode/outcomes/prices.ts";
import type { TraceEvent } from "../event-types.ts";
import { NO_USAGE_RECORD } from "../event-types.ts";
import type { MeasureState, SummaryRequest } from "./compaction-usage.types.ts";

/** A request and the summary record it wrote are stamped milliseconds apart (measured: 5 ms); a minute is far more than that and far less than the gap between two compactions. */
export const SUMMARY_MATCH_MS = 60_000;
const COMPACT_QUERY_SOURCE = "compact";

/**
 * The batch an ingest appends, with the usage of each compaction's summary call where the store holds the exporter's request for it: the compactions of the batch, and the ones
 * already stored `unmeasured` whose request has arrived since (the receiver is another writer, so it is often later than the transcript). A late one is a corrected copy of the
 * stored event and replaces it (SUPERSEDED); one still `unmeasured` is not appended again.
 * @param batch the batch an ingest appends, whose compactions may gain their usage from requests the store holds
 * @param stored the store's events, among them the `api_request` lines of `otel-receiver.ts`
 */
export function withCompactionUsage(batch: TraceEvent[], stored: TraceEvent[]): TraceEvent[] {
  const requests = stored.filter((event) => (event.kind as string) === "api_request") as unknown as SummaryRequest[];
  if (requests.length === 0) return batch;
  const inBatch = new Set(batch.map((event) => event.id));
  const late = stored.filter((event) => event.kind === "compaction" && event.unmeasured === NO_USAGE_RECORD && !inBatch.has(event.id));
  const measured = new Map(measureCompactions([...batch.filter((event) => event.kind === "compaction"), ...late], requests).map((event) => [event.id, event]));
  return [...batch.map((event) => measured.get(event.id) ?? event), ...late.map((event) => measured.get(event.id) as TraceEvent).filter((event) => event.unmeasured === undefined)];
}

/**
 * The compactions with the usage of the call that wrote their summary, where Claude Code's exporter saw it: `api_request` with `query_source: "compact"`, of the same session id,
 * nearest the summary record, each request used once. Its tokens go in the store's shape (an unsplit cache write at the 1-hour rate, as the COST definition says), priced by `costOf`:
 * `null` for a model with no price, never 0. A compaction with no such request, or whose request lacks a count, is returned as it came: `unmeasured`, not free.
 * It is a SEPARATE API call from every turn, so no turn changes and none is added.
 * @param compactions the compaction events to measure
 * @param requests the exporter's requests the store holds, among them the summary calls
 */
export function measureCompactions(compactions: TraceEvent[], requests: SummaryRequest[]): TraceEvent[] {
  const wanted = requests.filter((request) => request.kind === "api_request" && request.querySource === COMPACT_QUERY_SOURCE && request.sessionId !== null);
  const used = new Set<string>();
  return compactions.toSorted((a, b) => a.at - b.at).map((compaction) => measuredCompaction(compaction, { wanted, used }));
}

function measuredCompaction(compaction: TraceEvent, { wanted, used }: MeasureState): TraceEvent {
  if (compaction.kind !== "compaction" || compaction.transcript === undefined) return compaction;
  const found = nearestSummaryCall(compaction, { wanted, used });
  if (!found) return compaction;
  used.add(found.id);
  const tokens: Tokens = { input: found.usage.input as number, output: found.usage.output as number, cacheRead: found.usage.cacheRead as number, cacheWrite5m: 0, cacheWrite1h: found.usage.cacheCreation as number };
  const measured: TraceEvent = { ...compaction, tokens, costUsd: found.model === null ? undefined : (costOf(found.model, tokens) ?? undefined) };
  if (found.model !== null) measured.model = found.model;
  delete measured.unmeasured;
  return measured;
}

function nearestSummaryCall(compaction: TraceEvent, { wanted, used }: MeasureState): SummaryRequest | undefined {
  const near = wanted.filter((request) => request.sessionId === compaction.transcript && !used.has(request.id) && Math.abs(request.at - compaction.at) <= SUMMARY_MATCH_MS)
    .toSorted((a, b) => Math.abs(a.at - compaction.at) - Math.abs(b.at - compaction.at) || a.at - b.at);
  return near.find(({ usage }) => [usage.input, usage.output, usage.cacheRead, usage.cacheCreation].every((count) => count !== null));
}
