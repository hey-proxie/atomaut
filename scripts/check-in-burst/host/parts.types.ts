/**
 * The types of `parts.ts`: what `host/tool-preload.ts` writes, and how a call's wait is split.
 */
import type { CallerCall } from "../burst.types.ts";

/** One request to the board, on the host's clock (ms since the epoch): made, its answer's headers, and its end. */
export type RequestTimes = Readonly<{ route: string; createdAt: number; headersAt?: number; endedAt?: number; status?: number }>;

/** What one call's process wrote of itself. */
export type ProcessRecord = Readonly<{ startedAt: number; loopDelayMs: number; cpuMs: number; requests: readonly RequestTimes[] }>;

/** A stretch of the host's clock (ms since the epoch). */
export type Span = Readonly<{ from: number; to: number }>;

/** One part of a call's wait, in ms. */
export type Part = Readonly<{ name: string; ms: number }>;

/** A call split: whether it is late, its parts longest first, and the host's time it spans (null when its process wrote nothing). */
export type Split = Readonly<{ id: string; kind: CallerCall["kind"]; isLate: boolean; hostReadMs: number | null; callMs: number; parts: readonly Part[]; span: Span | null }>;
