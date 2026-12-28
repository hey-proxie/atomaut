import assert from "node:assert/strict";

import type { Condition } from "./until.types.ts";

const POLL_MS = 5;
const POLLS = 600;

/** Resolves once `isMet` does, and fails the test after three seconds. */
export async function until(isMet: Condition): Promise<void> {
  for (let poll = 0; poll < POLLS; poll += 1) {
    if (await isMet()) return;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  assert.fail("it never held");
}
