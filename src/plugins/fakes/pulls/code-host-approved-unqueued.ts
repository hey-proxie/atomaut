// @ts-check
import { present } from "../../../lib/present.ts";
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../code-host-rows.ts";

/**
 * The reviews and merge-queue reads of the approved-unqueued reading, over `world`. The REST list spells a review's time `submitted_at`, and the GraphQL window spells it `submittedAt`. The window lists the most recently updated merged pull requests first, and a pull request never updated since it merged counts as old as its merge.
 * @param world the world the reads read from
 */
export function approvedUnqueuedOperations(world: FakeRowsWorld): Pick<CodeHostRows, "reviewsOf" | "mergedWindowOf"> {
  return {
    reviewsOf: ({ number }) => reviewsOfPull(world, number),
    mergedWindowOf: ({ window }) => newestMergedPulls(world, window),
  };
}

function reviewsOfPull(world: FakeRowsWorld, number: number) {
  const pull = world.pulls.get(number);
  if (pull === undefined) throw new Error(`the fake holds no pull request #${number}`);
  return (pull.reviews ?? []).map(({ state, submittedAt }) => ({ state, submitted_at: submittedAt }));
}

function newestMergedPulls(world: FakeRowsWorld, window: number) {
  return world.pulls.values()
    .filter((pull) => pull.merged && pull.mergedAt !== null).toArray()
    .toSorted((a, b) => Date.parse(b.updatedAt ?? present(b.mergedAt, "the merge time of the second pull request")) - Date.parse(a.updatedAt ?? present(a.mergedAt, "the merge time of the first pull request")))
    .slice(0, window)
    .map((pull) => ({ number: pull.number, mergedAt: pull.mergedAt, reviews: [...(pull.reviews ?? [])], queuedAt: [...(pull.queuedAt ?? [])] }));
}
