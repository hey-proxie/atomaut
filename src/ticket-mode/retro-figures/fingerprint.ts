/**
 * The fingerprint of an escalation (HEY-636): a keyed hash of a card's words, so that the same question is known again and no question is kept. The key is made on the host, readable by its owner alone, and stays there.
 */
import { createHmac } from "node:crypto";
import { join } from "node:path";

import { ESCALATION_ITEMS } from "../decisions/escalation.ts";
import { boardKey } from "../remote-access/board-key.ts";

export const fingerprintKeyPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "retro-fingerprint.key");

/** The key under `stateDirectory`, made first when there is none. THROWS when it cannot be made or read, or the file holds no key. */
export const fingerprintKey = (stateDirectory: string): string => boardKey(fingerprintKeyPath(stateDirectory));

/** The hash under `key` of the card `reason` with case, spacing, ticket keys and numbers removed; nothing for a card that names no item of the escalation list. PURE. */
export function fingerprintOf(key: string, reason: string): string | undefined {
  if (ESCALATION_ITEMS.every(({ label }) => !reason.startsWith(`${label} —`))) return undefined;
  const words = reason.replaceAll(/\b[a-z][\da-z]*-\d+\b/gi, "").replaceAll(/\d+/g, "").toLowerCase().replaceAll(/\s+/g, " ").trim();
  return createHmac("sha256", key).update(words).digest("hex").slice(0, 32);
}
