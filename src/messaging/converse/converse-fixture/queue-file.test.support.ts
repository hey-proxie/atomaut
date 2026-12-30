/** The queue file as a test reads and fills it. */

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

import { RECIPIENT } from "../../converse.ts";
import type { QueuedEntry } from "./queue-file.test.support.types.ts";

export const START = Date.parse("2026-10-02T10:00:00Z");

/**
 * @param path the queue file to add to
 * @param count how many orders the queue already holds for the session
 * @param session the session the orders are for, the liaison unless said
 */
export function fillQueue(path: string, count: number, session: string = RECIPIENT) {
  for (let index = 0; index < count; index += 1) queueEarlierOrder(path, session, `earlier order ${index}`);
}

function queueEarlierOrder(path: string, session: string, prompt: string) {
  const id = `handoff/${session}/${createHash("sha256").update(prompt).digest("hex").slice(0, 8)}`;
  appendFileSync(path, `${JSON.stringify({ id, session, prompt, queuedAt: START - 60_000, decision: false })}\n`);
}

/** One order in a queue file, as `appendOrder` writes it. */
/**
 * @param path the queue file to read
 * @returns the entries the queue file holds
 */
export function entries(path: string): QueuedEntry[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}
