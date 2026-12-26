import type { PaneTail } from "./pool-pane-read.types.ts";
import type { LeakPattern } from "./pane-redact.types.ts";

import { type Phase } from "../queue/queue-entries-and-outcomes.ts";
import type { Redaction } from "./pane-redact.types.ts";
import type { PanePrompt } from "./safety-prompt.types.ts";

/** The seams of the pane route: the clock and the pool's pane read. */
export type PaneRouteDependencies = Readonly<{ now: () => number; pane?: (key: string, lines: number) => Promise<PaneTail | null> }>;

/** Reads a pane's tail for a ticket key and a line count. */
export type PaneRead = Readonly<{
  key: string; phase: Phase; workspace: string | null; pane: string | null; lines: number;
  text: string | null; why?: string; redactions: readonly Redaction[]; prompt: PanePrompt | null; readAt: number;
}>;

/** An answer of the pane route: a status and its body. */
export type Answer = [number, unknown];

/** The error body of an answer. */
export type ErrorBody = { error: string };

/** A request to the pane route: its method, path and query. */
export type PaneRequest = { method: string; path: string; query: URLSearchParams };

/** The route's dependencies, with its pane read present. */
export type WithPane = { pane: NonNullable<PaneRouteDependencies["pane"]> };

/** A ticket key and a count of lines asked of the pane route. */
export type PaneAsk = { key: string; lines: number };

/** A pane's tail as the route answers it. */
export type PaneRecord = { tail: PaneTail; lines: number; readAt: number; patterns: readonly LeakPattern[] };

