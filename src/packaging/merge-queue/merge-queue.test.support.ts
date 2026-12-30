/** The fixtures the tests of `merge-queue.test.ts` share with the tests moved out of it. */

/**
 * A green, conflict-free pull request as the queue reads it.
 * @param over the fields that replace the defaults
 */
export const pr = (over: object) => ({
  number: 1, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", isDraft: false,
  statusCheckRollup: [{ name: "ci", conclusion: "SUCCESS" }], ...over,
});
