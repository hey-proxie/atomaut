/**
 * A board item, typed to what the PRODUCER actually emits rather than to what this file finds convenient. `tsc` caught the narrower version: `board-snapshot.ts` can return `number: null` and `state: null`, which the narrower type refused.
 */
export type BoardItem = { number: number | null, state: string | null, status: string | null };

/** The options of the drift check: the Status names this code writes, which default to the list it names. */
export type VocabularyDriftOptions = { written?: readonly string[]; };

/** The Status names the board cannot accept, in the order they are written. */
export type VocabularyDriftReading = { missing: string[]; };

/** The options of the contradiction check: the resting Status, and the live Statuses a closed row may not carry. */
export type StatusContradictionOptions = { done?: string; live?: string[]; };

/** The rows the board's Statuses contradict: closed rows at a live Status, open rows at Done, and closed rows with no Status. */
export type StatusContradictions = { closedButLive: BoardItem[]; openButDone: BoardItem[]; closedUnboarded: BoardItem[]; };
