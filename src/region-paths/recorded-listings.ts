/**
 * A listing git has already given this run: the two readers of the tree ask here before they start `git`, and start it for whatever is not recorded.
 * Nothing is recorded unless somebody says so, which in this repository only the test runner does (`test-host/tree-listing-setup.ts`).
 * A LEAF ON PURPOSE: it imports nothing, so loading it before a test file loads no product module, and none resolves the project's checkout too early.
 */

/** What git printed for `args` in `directory`; `undefined` when that was not recorded, and it throws where git failed. */
export type ListingRecord = (directory: string, args: readonly string[]) => string | undefined;

const nothingRecorded: ListingRecord = () => undefined;
let record = nothingRecorded;

/**
 * Makes `answer` the record of this process.
 * @param answer what was recorded; none, when left out
 */
export function answerListingsFrom(answer: ListingRecord = nothingRecorded): void {
  record = answer;
}

/**
 * What was recorded of `git <args>` in `directory`, as {@link ListingRecord} answers.
 * @param directory the directory git would run in
 * @param args the arguments git would be given
 */
export const recordedListing = (directory: string, args: readonly string[]): string | undefined => record(directory, args);
