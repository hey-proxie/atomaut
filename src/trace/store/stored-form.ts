/**
 * The two forms of an event's empty values. A store line says `null`; in memory the field holds `undefined`, or the name below where `null` says more than a field left out.
 * A line is turned into the memory form once, where it is parsed, and back where one is written, so the lines on disk are what they were.
 */
import type { TraceEvent } from "./event-types.ts";

/** What a stored `null` is in memory, by field. */
const IN_MEMORY = new Map<string, string | undefined>([
  ["outcome", "untold"], ["keyedBy", "none"], ["toolCall", "none"], ["toolMs", "none"], ["toolRead", "none"],
  ...["actor", "state", "headSha", "completedAt", "runId", "cost", "costUsd", "wallClockMs", "deliveryLagMs", "querySource", "draft", "servedBy"].map((field) => [field, undefined] as const),
]);

/**
 * The event of one stored line. A field the line leaves out stays left out.
 * @param text the line, as JSON
 */
export function eventOfStoredText(text: string): TraceEvent {
  const event = JSON.parse(text);
  for (const [field, value] of IN_MEMORY) if (event[field] === null) event[field] = value;
  return event as TraceEvent;
}

/**
 * The line an event is stored as, with no newline: each field that holds its empty value in memory is written as `null`.
 * @param event the event to write
 */
export const storedLineOf = (event: TraceEvent): string => JSON.stringify(storedFormOf(event));

/**
 * The event as its stored line holds it, for a line or a printed JSON.
 * @param event the event, in memory
 */
export function storedFormOf(event: TraceEvent): Record<string, unknown> {
  return Object.fromEntries(Object.entries(event).map(([field, value]) => [field, writtenValueOf(field, value)]));
}

const writtenValueOf = (field: string, value: unknown): unknown => (IN_MEMORY.has(field) && value === IN_MEMORY.get(field) ? null : value);
