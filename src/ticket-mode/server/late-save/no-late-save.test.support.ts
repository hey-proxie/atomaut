/** The case that a fixture's board has no save due once its test is over: such a save would make the test's folder again after its removal. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { JOIN_MS } from "../../queue-store/store.ts";
import type { BoardMaker, Timers } from "./no-late-save.test.support.types.ts";

/**
 * Two tests, since the folder goes between them: the first leaves a board of `make` with a reading that waits to be saved, and the second finds that nothing is due.
 * @param fixture the fixture's name, for the titles
 * @param make makes the board as the fixture's tests do
 */
export function testNoSaveIsLate(fixture: string, make: BoardMaker): void {
  const due = new Set<object>();
  const real: Timers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  test(`${fixture}: a board is left with a reading that waits to be saved`, () => leaveSaveDue(make, due, real));
  test(`${fixture}: no save is due once that test's folder is gone`, () => {
    Object.assign(globalThis, real);
    assert.equal(due.size, 0, "the save was made, and its timer called off, before the folder was removed");
  });
}

/**
 * Makes a board with `make` and changes a reading of its queue, whose save is then held in `due`; `real` are the timer functions every other timer keeps.
 * The free slot is changed first, since the first change of a loaded queue is saved at once, whatever it is.
 */
async function leaveSaveDue(make: BoardMaker, due: Set<object>, real: Timers): Promise<void> {
  const { store } = await make();
  holdSaves(due, real);
  store.set({ ...store.get(), max: store.get().max + 1 });
  store.set({ ...store.get(), ciBudget: 200 });
  assert.equal(due.size, 1, "POSITIVE CONTROL: the save by timer is due as the test ends");
}

/** Holds each timer of the queue's joined save in `due` until it is called off, and leaves every other timer to the `real` functions. */
function holdSaves(due: Set<object>, real: Timers): void {
  const hold = () => {
    const timer = { unref: () => timer };
    due.add(timer);
    return timer;
  };
  Object.assign(globalThis, {
    setTimeout: (...asked: Parameters<typeof setTimeout>) => (asked[1] === JOIN_MS ? hold() : real.setTimeout(...asked)),
    clearTimeout: (timer: NodeJS.Timeout) => { if (!due.delete(timer)) real.clearTimeout(timer); },
  });
}
