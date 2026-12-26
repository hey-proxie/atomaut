/** What git printed for `commandArguments` in `directory`; `undefined` when that was not recorded, and it throws where git failed. */
export type ListingRecord = (directory: string, commandArguments: readonly string[]) => string | undefined;

/** The one listing record this process answers from, held in a slot so it can be replaced. */
export type ListingRecordSlot = { record: ListingRecord };
