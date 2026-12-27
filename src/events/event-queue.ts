import type { QueueLine } from "../event-receiver.types.ts";

/**
 * The event the queue line `text` holds, or null for a line that is not one.
 * @param text one line of the queue, trimmed
 */
export function parseEvent(text: string): QueueLine | null {
  const value: unknown = jsonOrNull(text);
  return isQueueLine(value) ? value : null;
}

function isQueueLine(value: unknown): value is QueueLine {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.deliveryId === "string" && typeof record.event === "string";
}

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
