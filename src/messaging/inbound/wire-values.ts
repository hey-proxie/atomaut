/**
 * Reading what came over the wire: nothing a stranger sent is believed, or kept as text.
 */

import { createHash } from "node:crypto";

import type { ChairmanSite, ContentDescription, UpdatePart } from "../inbound.types.ts";

/**
 * @throws {TypeError} when the chairman's ids are not both safe integers: with an id missing, "the sender's id equals the chairman's" would
 *   be `null === undefined`-shaped and an update with no sender could be accepted by accident.
  * @param need what is checked
  * @param need.chairman the ids the caller is configured with
 */
export function checkedChairman({ chairman }: ChairmanSite) {
  if (!isObject(chairman) || safeId(chairman.userId) === null || safeId(chairman.chatId) === null) {
    throw new TypeError("acceptUpdate: chairman.userId and chairman.chatId must both be integers");
  }
  return chairman;
}

export function isObject(value: unknown): value is UpdatePart {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * An id only when it is a safe integer; anything else is attacker text and is not recorded.
 * @param value what was read from the update
 */
export function safeId(value: unknown): number | null {
  return Number.isSafeInteger(value) ? value as number : null;
}

/**
 * What the ledger may hold about it: never the text.
 * @param content the text or data to describe
 */
export function describeContent(content: unknown): ContentDescription {
  if (typeof content !== "string") return { length: null, sha256: null };
  return { length: content.length, sha256: createHash("sha256").update(content, "utf8").digest("hex") };
}
