import assert from "node:assert/strict";

const POLL_MS = 5;
const POLLS = 600;

/** Resolves once `holds` does, and fails the test after three seconds. */
export async function until(holds: () => boolean | Promise<boolean>): Promise<void> {
  for (let poll = 0; poll < POLLS; poll += 1) {
    if (await holds()) return;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  assert.fail("it never held");
}
