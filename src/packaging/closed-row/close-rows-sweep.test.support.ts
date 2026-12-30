/** The fixtures the tests of `close-rows-sweep.test.ts` share with the tests moved out of it. */

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { FakeRowPull } from "../../plugins/fakes/code-host-rows.ts";

/**
 * A merged pull request of the world.
 * @param number the pull request's number
 * @param mergedAt the ISO time it merged
 */
export const mergedPull = (number: number, mergedAt: string): FakeRowPull => ({ number, body: "", headRefName: `agent/x-${number}`, labels: [], isDraft: false, armed: false, merged: true, mergedAt, createdAt: mergedAt, comments: [] });

export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** The fake code host with `pulls` as its merged pull requests, substituted. */
export function worldWith(pulls: FakeRowPull[]) {
  const host = createFakeCodeHost();
  for (const pull of pulls) host.rowsWorld.pulls.set(pull.number, pull);
  substituteCodeHost(host);
  return host.rowsWorld;
}
