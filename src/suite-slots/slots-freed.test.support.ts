/** What the tests of suite slots ask once a slot was given up. */
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import { lockedSlots } from "./suite-slot-record.ts";

/**
 * How long a freed slot may still be locked. The shell that held it starts a `sleep` that lets go of the lock as it starts, and a shell killed in between leaves that to do: about a millisecond.
 * It is less than the second that `sleep` lasts, so one that kept the lock is still found.
 */
const LET_GO_MS = 500;
const LOOK_EVERY_MS = 5;

/** Asserts that none of the slots numbered `indexes` in `directory` is locked, or that the last lock goes within {@link LET_GO_MS}. */
export async function assertSlotsFreed(directory: string, indexes: number[]): Promise<void> {
  const stop = Date.now() + LET_GO_MS;
  while (lockedSlots(directory, indexes) > 0 && Date.now() < stop) await sleep(LOOK_EVERY_MS);
  assert.equal(lockedSlots(directory, indexes), 0);
}
