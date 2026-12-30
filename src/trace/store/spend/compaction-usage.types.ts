/** What of an `otel-receiver.ts` `api_request` the join reads (the store holds it under `kind: "api_request"`; a line's `querySource: null` is left out once read). */
export type SummaryRequest = { kind?: string; id: string; at: number; sessionId: string | null; querySource?: string; model: string | null;
  usage: { input: number | null; output: number | null; cacheRead: number | null; cacheCreation: number | null }; };

/** The requests still to be matched to compactions, and the ids already used. */
export type MeasureState = { wanted: SummaryRequest[]; used: Set<string> };
