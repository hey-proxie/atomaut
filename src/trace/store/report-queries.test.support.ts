import type { TraceEvent } from "./event-types.ts";

export const DAY = "2026-10-10";

export const T0 = Date.parse(`${DAY}T00:00:00Z`);

export const MINUTE = 60_000;

export const at = (minute: number) => T0 + minute * MINUTE;

export const base = (id: string, kind: string, extra: Record<string, unknown>) => ({
  id, kind, source: "transcript", session: "worker-9001", row: null, pr: null, repo: null, cause: null, causeKey: null, wakeId: null, ...extra,
}) as unknown as TraceEvent;
