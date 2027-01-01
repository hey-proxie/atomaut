// @ts-check
/** The file of batch `at` in the session's folder, counted from 1. PURE. */
export const batchFile = (at: number): string => `notes-${at + 1}.json`;
