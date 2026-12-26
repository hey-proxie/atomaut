// @ts-check
import type { FakeRowPull, FakeRowsWorld } from "../code-host-rows.ts";

/**
 * Puts pull request `number` into `world` with `over` laid on the plain open one, and answers it, so a test may change it afterwards.
 * @param world the in-memory code host's world the pull request is put into
 * @param number the pull request's number
 * @param over the fields laid on the plain open pull request
 */
export function fakePull(world: FakeRowsWorld, number: number, over: Partial<FakeRowPull> = {}): FakeRowPull {
  const pull: FakeRowPull = { number, body: "", headRefName: `branch-${number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: new Date(world.now()).toISOString(), comments: [], ...over };
  world.pulls.set(number, pull);
  return pull;
}
